// Webhooks (M29): a deck's owner gives an address, and Daymark posts to it when one of the deck's
// moments arrives, signed with the webhook's secret. The same pass runs on Node (a timer in
// main.ts) and on Workers (the Durable Object's alarm, set for the next moment due).

import { randomBytes, randomUUID } from 'node:crypto';

import {
  WebhookPutSchema,
  happenedBetween,
  deckPath,
  momentPath,
  nextHappeningAt,
  type Deck,
  type MomentTime,
  type Webhook,
} from '@daymark/core';
import {
  deleteWebhook,
  getDeck,
  getWebhook,
  listWebhooks,
  markWebhookChecked,
  recordWebhookCall,
  rotateWebhookSecret,
  setWebhook,
  type Db,
  type User,
} from '@daymark/db';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';

import { requireRole } from './members';
import { SecretError, type SecretBox } from './secrets';

type Env = { Variables: { user: User } };
/**
 * Makes a call. `publicOnly` asks it to refuse an address on a local network as it connects: the
 * Node fetcher (`webhook-node.ts`) resolves the name, checks every address and connects to the one
 * it checked. Workers' `fetch` ignores it, as a Worker can't reach a private network at all.
 */
export type Fetcher = (input: Request, options?: { publicOnly: boolean }) => Promise<Response>;

/** Thrown by a fetcher that refused an address on a local network. */
export class LocalAddressError extends Error {
  constructor() {
    super(LOCAL_ONLY_ADMIN);
    this.name = 'LocalAddressError';
  }
}
const LOCAL_ONLY_ADMIN = 'Only an admin can send webhooks to a local network address';

/** A moment that arrived while the server was off longer than this isn't sent any more. */
export const CATCH_UP_MS = 24 * 3_600_000;
/** At most this many calls per deck in one pass, so a deck of many moments can't flood a server. */
const MAX_PER_PASS = 20;
const TIMEOUT_MS = 10_000;

/** What a webhook says when its sealed secret no longer opens (M42). */
const LOST_SECRET =
  'Its secret was sealed under a secret this Daymark no longer has: make a new one';

export const newWebhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;

/** `t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`, as the docs describe for receivers. */
export async function webhookSignature(secret: string, body: string, unixSeconds: number) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${String(unixSeconds)}.${body}`),
  );
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `t=${String(unixSeconds)},v1=${hex}`;
}

/** Whether an IPv4 address is on a private, local or otherwise special network. */
function privateV4(host: string): boolean {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return false;
  }
  const [a = 0, b = 0] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

/** An IPv6 address as its eight 16-bit groups, or `null` when it isn't one. */
function groupsV6(host: string): number[] | null {
  let text = host;
  // A dotted v4 tail (`::ffff:10.0.0.1`) is two groups.
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)?.[1];
  if (tail) {
    const v4 = tail.split('.').map(Number);
    if (v4.some((n) => n > 255)) return null;
    const [a = 0, b = 0, c = 0, d = 0] = v4;
    text = `${text.slice(0, -tail.length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const part = (s: string | undefined) => (s ? s.split(':') : []);
  const head = part(halves[0]);
  const rest = part(halves[1]);
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (all.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.map((g) => parseInt(g, 16));
}

const v4From = (high: number, low: number) =>
  `${String(high >> 8)}.${String(high & 255)}.${String(low >> 8)}.${String(low & 255)}`;

/**
 * Whether an IP address (v4, or v6 without brackets) is loopback, private, link-local, unique
 * local, or one of the forms that wrap a v4 address (mapped, compatible, NAT64). 6to4
 * (`2002::/16`) and Teredo (`2001::/32`) carry a v4 address inside: local when it is (M39).
 */
export function localAddress(ip: string): boolean {
  const host = ip.toLowerCase();
  if (!host.includes(':')) return privateV4(host);
  if (
    host.startsWith('::') ||
    /^f[cd]/.test(host) ||
    /^fe[89ab]/.test(host) ||
    host.startsWith('64:ff9b:') ||
    host.startsWith('ff')
  ) {
    return true;
  }
  const g = groupsV6(host);
  if (!g) return true;
  if (g[0] === 0x2002) return privateV4(v4From(g[1] ?? 0, g[2] ?? 0));
  if (g[0] === 0x2001 && g[1] === 0) {
    // Teredo: the server's address as it is, the client's with every bit flipped.
    return (
      privateV4(v4From(g[2] ?? 0, g[3] ?? 0)) ||
      privateV4(v4From((g[6] ?? 0) ^ 0xffff, (g[7] ?? 0) ^ 0xffff))
    );
  }
  return false;
}

/**
 * Why an address can't take a webhook, or `null` when it can. Only admins may point one at their
 * own network (a Home Assistant at `homeassistant.local`, say): for anyone else the server would
 * otherwise call machines beside it that the internet can't reach.
 */
export function webhookTargetProblem(url: string, role: User['role']): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'That isn’t an address';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return 'Use an address that starts with https:// or http://';
  }
  if (parsed.username || parsed.password) return 'Leave the user name and password out';
  if (role === 'admin') return null;
  return localHostName(parsed.hostname) ? LOCAL_ONLY_ADMIN : null;
}

/**
 * Whether a URL's host names a machine on a local network by itself: `localhost`, a `.local` or
 * other private name, a bare name, or a local address. A name that only resolves to a local
 * address is caught when the call is made (`publicOnly`).
 */
export function localHostName(hostname: string): boolean {
  // `localhost.` is `localhost`: a name may end in the root's dot.
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  return (
    host === 'localhost' ||
    /\.(localhost|local|internal|lan|home\.arpa)$/.test(host) ||
    (!host.includes('.') && !host.includes(':')) ||
    localAddress(host)
  );
}

type Payload = {
  /** `moment.revealed` (M25): a covered moment opened before its time came. */
  type: 'moment.arrived' | 'moment.revealed' | 'ping';
  id: string;
  sentAt: string;
  deck: { id: string; name: string; url: string };
  moment: {
    id: string;
    headline: string;
    eyebrow: string;
    at: string;
    localDateTime: string;
    timeZone: string;
    /** M25: still covered, so the words are the placeholder and the time is the reveal's. */
    covered: boolean;
    url: string;
  } | null;
};

export function webhookPayload(
  deck: Deck,
  moment: MomentTime | null,
  baseUrl: URL,
  now: number,
  type: Payload['type'] = moment ? 'moment.arrived' : 'ping',
): Payload {
  const ref = deck.slug ?? deck.id;
  return {
    type,
    id: randomUUID(),
    sentAt: new Date(now).toISOString(),
    deck: { id: deck.id, name: deck.name, url: new URL(deckPath(ref), baseUrl).href },
    moment: moment && {
      id: moment.id,
      headline: moment.headline,
      eyebrow: moment.eyebrow,
      at: new Date(moment.instant).toISOString(),
      localDateTime: moment.localDateTime,
      timeZone: moment.timeZone,
      covered: moment.covered,
      url: new URL(momentPath(ref, moment.id), baseUrl).href,
    },
  };
}

/** One call: the HTTP status (null when nothing answered) and what went wrong, if anything. */
export async function deliver(
  fetcher: Fetcher,
  url: string,
  secret: string,
  payload: Payload,
  now: number,
  publicOnly: boolean,
): Promise<{ status: number | null; error: string | null }> {
  const body = JSON.stringify(payload);
  const request = new Request(url, {
    method: 'POST',
    // A redirect would send the call somewhere the owner didn't name.
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Daymark-Webhook/1',
      'Daymark-Event': payload.type,
      'Daymark-Delivery': payload.id,
      'Daymark-Signature': await webhookSignature(secret, body, Math.floor(now / 1000)),
    },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  try {
    const res = await fetcher(request, { publicOnly });
    await res.body?.cancel();
    if (res.ok) return { status: res.status, error: null };
    return { status: res.status, error: `The server answered ${String(res.status)}` };
  } catch (error) {
    if (error instanceof LocalAddressError) return { status: null, error: error.message };
    const timedOut = request.signal.aborted;
    return { status: null, error: timedOut ? 'No answer within 10 seconds' : 'Couldn’t reach it' };
  }
}

/**
 * Posts for every moment that arrived or was revealed (M25) since each webhook last looked, at
 * most a day back; a moment still covered when it arrives is sent under its placeholder. The
 * mark moves before the calls go out, so a moment is sent once even if a pass is cut short.
 * Returns how many calls were made.
 */
export async function sendDueWebhooks({
  db,
  baseUrl,
  now,
  fetcher,
  box,
  retryAfterMs = 2000,
}: {
  db: Db;
  baseUrl: URL;
  now: number;
  fetcher: Fetcher;
  /** Opens the webhooks' signing secrets, sealed at rest (M42). */
  box: SecretBox;
  retryAfterMs?: number;
}): Promise<number> {
  let calls = 0;
  for (const hook of listWebhooks(db)) {
    const from = Math.max(hook.checkedAt.getTime(), now - CATCH_UP_MS);
    if (from >= now) continue;
    const all = happenedBetween(hook.deck, from, now);
    let arrived = all.slice(0, MAX_PER_PASS);
    let upTo = now;
    const over = all[MAX_PER_PASS];
    if (over) {
      // More than a pass sends: stop just before the first one left over, so the next pass
      // (in 30 seconds, or the alarm a minute on) sends the rest instead of skipping them.
      const before = arrived.filter((m) => m.at < over.at);
      if (before.length > 0) {
        arrived = before;
        upTo = over.at - 1;
      }
    }
    markWebhookChecked(db, hook.deck.id, new Date(upTo));
    if (arrived.length === 0) continue;
    const { deck } = hook;
    // A pass may take minutes. The webhook is read again before each call, so an address that was
    // changed or removed, a new secret or a changed role counts at once.
    const send = async (payload: Payload) => {
      const [live] = listWebhooks(db, deck.id);
      if (!live) return null;
      const problem = webhookTargetProblem(live.url, live.ownerRole);
      if (problem) return { status: null, error: problem, refused: true };
      let secret: string;
      try {
        secret = await box.open('webhook-secret', live.secret);
      } catch {
        return { status: null, error: LOST_SECRET, refused: true };
      }
      return deliver(fetcher, live.url, secret, payload, now, live.ownerRole !== 'admin');
    };
    for (const { type, moment } of arrived) {
      // The moment too: one hidden, covered or moved meanwhile goes out as it is now, or not at all.
      const [live] = listWebhooks(db, deck.id);
      if (!live) break;
      const still = happenedBetween(live.deck, from, now).find(
        (h) => h.type === type && h.moment.id === moment.id,
      );
      if (!still) continue;
      // One payload for both tries, so a receiver that got the first knows the second by its id.
      const payload = webhookPayload(live.deck, still.moment, baseUrl, now, type);
      let result = await send(payload);
      // One more try for a server that is down or busy for a moment.
      if (result && !('refused' in result) && (result.status === null || result.status >= 500)) {
        await new Promise((resolve) => setTimeout(resolve, retryAfterMs));
        result = (await send(payload)) ?? result;
      }
      if (!result) break;
      recordWebhookCall(db, deck.id, {
        at: new Date(now),
        status: result.status,
        error: result.error,
      });
      if ('refused' in result) break;
      calls++;
    }
  }
  return calls;
}

/**
 * When the next moment of any deck with a webhook arrives or is revealed, for the Durable
 * Object's alarm.
 */
export function nextWebhookAt(db: Db, now: number): number | null {
  let soonest: number | null = null;
  for (const hook of listWebhooks(db)) {
    const next = nextHappeningAt(hook.deck, now);
    if (next !== null && (soonest === null || next < soonest)) soonest = next;
  }
  return soonest;
}

/** A deck's webhook in deck settings: set, change, remove, a new secret, and a test call. */
export function webhookApi({
  db,
  baseUrl,
  now,
  fetcher,
  box,
  body,
}: {
  db: Db;
  baseUrl: URL;
  now: () => number;
  fetcher: Fetcher;
  box: SecretBox;
  body: <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;
}) {
  const api = new Hono<Env>();
  // The secret is sealed at rest (M42) and opened for its owners, who sign checks with it.
  // One sealed under a secret Daymark no longer has shows no secret and says to make a new one,
  // so the panel still opens.
  const opened = async (hook: Webhook | null): Promise<Webhook | null> => {
    if (!hook) return null;
    try {
      return { ...hook, secret: await box.open('webhook-secret', hook.secret) };
    } catch (error) {
      if (!(error instanceof SecretError)) throw error;
      return { ...hook, secret: '', lastError: LOST_SECRET };
    }
  };
  const newSecret = () => box.seal('webhook-secret', newWebhookSecret());
  const notFound = () => new HTTPException(404, { message: 'Not found' });
  // A webhook is the deck's owners' to see and set (M23); editors and viewers get 403.
  const deckOf = (c: Context<Env>) => {
    requireRole(db, c, 'owner');
    const deck = getDeck(db, c.get('user').id, c.req.param('deck') ?? '');
    if (!deck) throw notFound();
    return deck;
  };

  api.get('/decks/:deck/webhook', async (c) => {
    const deck = deckOf(c);
    c.header('Cache-Control', 'no-store');
    return c.json(await opened(getWebhook(db, c.get('user').id, deck.id)));
  });
  api.put('/decks/:deck/webhook', async (c) => {
    const { url } = await body(c, WebhookPutSchema);
    const deck = deckOf(c);
    const problem = webhookTargetProblem(url, c.get('user').role);
    if (problem) throw new HTTPException(400, { message: problem });
    const hook = setWebhook(db, c.get('user').id, deck.id, url, await newSecret(), new Date(now()));
    if (!hook) throw notFound();
    return c.json(await opened(hook));
  });
  api.delete('/decks/:deck/webhook', (c) => {
    if (!deleteWebhook(db, c.get('user').id, deckOf(c).id)) throw notFound();
    return c.body(null, 204);
  });
  api.post('/decks/:deck/webhook/secret', async (c) => {
    const deck = deckOf(c);
    const hook = rotateWebhookSecret(db, c.get('user').id, deck.id, await newSecret());
    if (!hook) throw notFound();
    return c.json(await opened(hook));
  });
  // A `ping` the owner sends to see that the receiving end works and checks the signature.
  api.post('/decks/:deck/webhook/test', async (c) => {
    const deck = deckOf(c);
    const hook = await opened(getWebhook(db, c.get('user').id, deck.id));
    if (!hook) throw notFound();
    if (!hook.secret) throw new HTTPException(409, { message: LOST_SECRET });
    const problem = webhookTargetProblem(hook.url, c.get('user').role);
    if (problem) throw new HTTPException(400, { message: problem });
    const t = now();
    const result = await deliver(
      fetcher,
      hook.url,
      hook.secret,
      webhookPayload(deck, null, baseUrl, t),
      t,
      c.get('user').role !== 'admin',
    );
    recordWebhookCall(db, deck.id, { at: new Date(t), ...result });
    return c.json(result);
  });
  return api;
}

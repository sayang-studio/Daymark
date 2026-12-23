// M29: personal access tokens, the v1 API and its e-ink endpoints, OpenAPI, webhooks and photo
// search. Outside servers (Unsplash, Pexels, webhook receivers) are fakes; no real keys.
import { createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import type { ApiToken, Deck, PhotoResult, Webhook } from '@daymark/core';
import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { woffFaces } from '@daymark/storage';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp, type AppOptions } from './app';
import { createAuth, type Auth } from './auth';
import { joining } from './test-accounts';
import { loadConfig } from './config';
import type { NextAnswer } from './next';
import { sealStoredSecrets, sealedKeyId, secretBox } from './secrets';
import { sendDueWebhooks, webhookSignature, webhookTargetProblem, type Fetcher } from './webhooks';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const box = secretBox(SECRET);
const PASSWORD = 'correct horse battery';
const T0 = Date.parse('2027-01-10T12:00:00Z');

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let clock = T0;
let admin: Who;
let ana: Who;
let ben: Who;
let calls: Request[] = [];
/** The fake outside world: answers by address, and keeps every request it got. */
let answer: (request: Request) => Response | Promise<Response> = () => new Response('ok');
const fetcher: Fetcher = async (request) => {
  calls.push(request.clone());
  return answer(request);
};

function make(options: Partial<AppOptions> = {}) {
  app = createApp({
    db,
    auth,
    baseUrl: BASE,
    mode: 'multi-user',
    secret: SECRET,
    now: () => clock,
    fetcher,
    ...options,
  });
}

async function request(
  path: string,
  init: { method?: string; json?: unknown; cookie?: string; token?: string; origin?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (init.origin !== undefined) headers.origin = init.origin;
  else if (!init.token) headers.origin = BASE.origin;
  if (init.cookie) headers.cookie = init.cookie;
  if (init.token !== undefined) headers.authorization = `Bearer ${init.token}`;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, {
    method: init.method ?? 'GET',
    headers,
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
  });
}
async function call(
  path: string,
  init: Parameters<typeof request>[1] = {},
): Promise<{ status: number; body: unknown }> {
  const res = await request(path, init);
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : null };
}

async function signUp(email: string, name: string): Promise<Who> {
  const via = await joining(auth, db, email, name, PASSWORD);
  const res = await request(via.path, {
    method: 'POST',
    json: via.json,
  });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .find((c) => c.startsWith('daymark.session_token='));
  if (!cookie) throw new Error(`Sign-up failed: ${String(res.status)}`);
  const me = (await (await request('/api/me', { cookie })).json()) as User;
  return { ...me, cookie };
}

beforeEach(async () => {
  clock = T0;
  calls = [];
  answer = () => new Response('ok');
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user', rateLimit: false });
  make();
  admin = await signUp('cy@example.com', 'Cy');
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
});
afterEach(() => close());

async function token(who: Who, scope: 'read' | 'write', expiresInDays: number | null = null) {
  const res = await call('/api/tokens', {
    method: 'POST',
    cookie: who.cookie,
    json: { name: `${who.name}'s frame`, scope, expiresInDays },
  });
  expect(res.status).toBe(201);
  return res.body as { token: ApiToken; secret: string };
}

async function deck(who: Who, patch: Record<string, unknown> = {}, events: unknown[] = []) {
  const made = await call('/api/decks', {
    method: 'POST',
    cookie: who.cookie,
    json: { name: 'Lisbon', events },
  });
  const d = made.body as Deck;
  if (Object.keys(patch).length === 0) return d;
  return (await call(`/api/decks/${d.id}`, { method: 'PATCH', cookie: who.cookie, json: patch }))
    .body as Deck;
}

const fado = {
  localDateTime: '2027-02-21T19:00',
  timeZone: 'Europe/Lisbon',
  headline: 'Fado night',
};

describe('personal access tokens', () => {
  it('are shown once, kept only as a hash, and listed without the token', async () => {
    const { token: made, secret } = await token(ana, 'read', 30);
    expect(secret).toMatch(/^dmk_[A-Za-z0-9_-]{32}$/);
    expect(made).toMatchObject({ scope: 'read', prefix: secret.slice(0, 8), lastUsedAt: null });
    expect(made.expiresAt).toBe(new Date(T0 + 30 * 86_400_000).toISOString());
    const listed = await call('/api/tokens', { cookie: ana.cookie });
    expect(listed.body).toEqual([made]);
    expect(JSON.stringify(listed.body)).not.toContain(secret);
    const stored = db.all<{ token_hash: string }>(sql`select token_hash from api_tokens`);
    expect(stored[0]?.token_hash).toMatch(/^h1:[0-9a-f]{64}$/);
    expect(stored[0]?.token_hash).not.toContain(secret.slice(4));
  });

  it('see only their owner’s decks: another user’s token gets nothing', async () => {
    const lisbon = await deck(ana, {}, [fado]);
    const anas = (await token(ana, 'write')).secret;
    const bens = (await token(ben, 'write')).secret;
    expect((await call('/api/decks', { token: anas })).body).toMatchObject([{ id: lisbon.id }]);
    expect((await call('/api/decks', { token: bens })).body).toEqual([]);
    expect((await call(`/api/decks/${lisbon.id}`, { token: bens })).status).toBe(404);
    expect(
      (
        await call(`/api/decks/${lisbon.id}`, {
          method: 'PATCH',
          token: bens,
          json: { name: 'Mine' },
        })
      ).status,
    ).toBe(404);
    expect((await call(`/api/decks/${lisbon.id}`, { method: 'DELETE', token: bens })).status).toBe(
      404,
    );
    expect((await call(`/api/decks/${lisbon.id}`, { token: anas })).status).toBe(200);
  });

  it('only look with read access, and change things with write access from anywhere', async () => {
    const read = (await token(ana, 'read')).secret;
    const write = (await token(ana, 'write')).secret;
    expect(
      await call('/api/decks', { method: 'POST', token: read, json: { name: 'Nope' } }),
    ).toMatchObject({ status: 403, body: { code: 'token-scope' } });
    // A script sends no Origin; a token is never a cookie, so another site's Origin doesn't matter.
    expect(
      (await call('/api/decks', { method: 'POST', token: write, json: { name: 'Script' } })).status,
    ).toBe(201);
    expect(
      (
        await call('/api/decks', {
          method: 'POST',
          token: write,
          origin: 'https://elsewhere.example',
          json: { name: 'Dashboard' },
        })
      ).status,
    ).toBe(201);
    // Only a Daymark token skips the check: any other Authorization header with a cookie doesn't.
    expect(
      (
        await call('/api/decks', {
          method: 'POST',
          token: 'not-a-daymark-token',
          cookie: ana.cookie,
          origin: 'https://elsewhere.example',
          json: { name: 'Forged' },
        })
      ).status,
    ).toBe(403);
  });

  it('never reach the account, tokens or webhooks, and never act as an admin', async () => {
    const lisbon = await deck(admin);
    const write = (await token(admin, 'write')).secret;
    expect((await call('/api/me', { token: write })).body).toMatchObject({ role: 'user' });
    for (const [method, path, json] of [
      ['GET', '/api/tokens'],
      ['POST', '/api/tokens', { name: 'x', scope: 'write', expiresInDays: null }],
      ['PUT', '/api/account/email', { email: 'x@example.com', password: PASSWORD }],
      ['GET', `/api/decks/${lisbon.id}/webhook`],
      ['PUT', `/api/decks/${lisbon.id}/webhook`, { url: 'https://hooks.example.com/' }],
    ] as const) {
      expect((await call(path, { method, token: write, ...(json ? { json } : {}) })).status).toBe(
        403,
      );
    }
    expect(
      (await call('/api/settings', { method: 'PATCH', token: write, json: { landingPage: false } }))
        .status,
    ).toBe(403);
    expect((await call('/api/admin/update', { token: write })).status).toBe(404);
    expect((await call('/api/admin/users', { token: write })).status).toBe(404);
  });

  it('stop working when revoked or run out, even beside a valid session cookie', async () => {
    const { token: made, secret } = await token(ana, 'read', 1);
    expect((await call('/api/decks', { token: secret })).status).toBe(200);
    clock = T0 + 86_400_000;
    expect((await call('/api/decks', { token: secret, cookie: ana.cookie })).status).toBe(401);
    clock = T0;
    expect(
      (await call(`/api/tokens/${made.id}`, { method: 'DELETE', cookie: ben.cookie })).status,
    ).toBe(404);
    expect(
      (await call(`/api/tokens/${made.id}`, { method: 'DELETE', cookie: ana.cookie })).status,
    ).toBe(204);
    const res = await request('/api/decks', { token: secret });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('invalid_token');
    expect((await call('/api/decks', { token: 'dmk_made-up' })).status).toBe(401);
    expect((await call('/api/decks', { token: '' })).status).toBe(401);
  });

  it('refuse a token without a name or with a scope that doesn’t exist', async () => {
    expect(
      (
        await call('/api/tokens', {
          method: 'POST',
          cookie: ana.cookie,
          json: { name: '', scope: 'read', expiresInDays: null },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call('/api/tokens', {
          method: 'POST',
          cookie: ana.cookie,
          json: { name: 'x', scope: 'admin', expiresInDays: null },
        })
      ).status,
    ).toBe(400);
  });
});

describe('/api/v1/next', () => {
  const later = { ...fado, localDateTime: '2027-06-01T09:00', headline: 'Summer' };

  it('answers anyone for a deck shared by link, with how long until its next moment', async () => {
    const lisbon = await deck(ana, { access: 'link', slug: 'lisbon' }, [later, fado]);
    const res = await call('/api/v1/next?deck=lisbon');
    expect(res.status).toBe(200);
    const body = res.body as NextAnswer;
    expect(body.deck).toEqual({
      id: lisbon.id,
      name: 'Lisbon',
      url: 'http://localhost:3000/d/lisbon',
    });
    expect(body.next).toMatchObject({
      headline: 'Fado night',
      at: '2027-02-21T19:00:00.000Z',
      localDateTime: '2027-02-21T19:00',
      timeZone: 'Europe/Lisbon',
      days: 42,
      words: 'In 42 days',
      countdown: { days: 42, hours: 7, minutes: 0, seconds: 0 },
    });
    expect(body.next?.url).toBe(`http://localhost:3000/d/lisbon/${body.next?.id ?? ''}`);
  });

  it('answers only the owner for a private deck, through a token or a session', async () => {
    const lisbon = await deck(ana, {}, [fado]);
    expect((await call(`/api/v1/next?deck=${lisbon.id}`)).status).toBe(404);
    const anas = (await token(ana, 'read')).secret;
    const bens = (await token(ben, 'read')).secret;
    expect((await call(`/api/v1/next?deck=${lisbon.id}`, { token: anas })).status).toBe(200);
    expect((await call(`/api/v1/next?deck=${lisbon.id}`, { cookie: ana.cookie })).status).toBe(200);
    expect((await call(`/api/v1/next?deck=${lisbon.id}`, { token: bens })).status).toBe(404);
    expect((await call(`/api/v1/next?deck=${lisbon.id}`, { token: 'dmk_nope' })).status).toBe(401);
  });

  it('without a deck, is the owner’s next moment across all their decks', async () => {
    await deck(ana, {}, [later]);
    await deck(ana, {}, [fado]);
    await deck(ben, {}, [{ ...fado, localDateTime: '2027-01-11T09:00', headline: 'Ben’s' }]);
    expect((await call('/api/v1/next')).status).toBe(401);
    const res = await call('/api/v1/next', { token: (await token(ana, 'read')).secret });
    expect(res.body).toMatchObject({ deck: null, next: { headline: 'Fado night' } });
    clock = Date.parse('2027-07-01T00:00:00Z');
    expect((await call('/api/v1/next', { cookie: ana.cookie })).body).toMatchObject({ next: null });
  });

  it('as plain text: the moment, how long, its date and the deck', async () => {
    await deck(ana, { access: 'link', slug: 'lisbon' }, [fado]);
    const res = await request('/api/v1/next.txt?deck=lisbon');
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(await res.text()).toBe('Fado night\nIn 42 days\n21 February 2027\nLisbon\n');
  });

  it('as a greyscale PNG sized for e-ink, when the fonts are there', async () => {
    await deck(ana, { access: 'link', slug: 'lisbon' }, [fado]);
    expect((await request('/api/v1/next.png?deck=lisbon')).status).toBe(503);
    const require = createRequire(import.meta.url);
    make({
      faces: woffFaces(async (file) => {
        const id = /^(.*?)-latin/.exec(file)?.[1] ?? '';
        try {
          const dir = join(dirname(require.resolve(`@fontsource/${id}/package.json`)), 'files');
          return new Uint8Array(await readFile(join(dir, file)));
        } catch {
          return null;
        }
      }),
    });
    const res = await request('/api/v1/next.png?deck=lisbon&width=600&height=448');
    expect(res.headers.get('content-type')).toBe('image/png');
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(meta).toMatchObject({ width: 600, height: 448, channels: 1 });
    expect((await request('/api/v1/next.png?deck=lisbon&width=5000')).status).toBe(400);
    expect((await request('/api/v1/next.png?deck=nope')).status).toBe(404);
  });
});

describe('headers and limits (M42)', () => {
  it('gives every answer a content policy that fits it', async () => {
    make({ adminIndex: '<!doctype html><title>Daymark</title>' });
    const json = await request('/api/me', { cookie: ana.cookie });
    expect(json.headers.get('content-security-policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(json.headers.get('permissions-policy')).toContain('camera=()');
    expect(json.headers.get('x-content-type-options')).toBe('nosniff');
    const admin = await request('/app/decks');
    expect(admin.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(admin.headers.get('content-security-policy')).toContain('blob:');
    const lisbon = await deck(ana, { access: 'link' }, [fado]);
    const page = await request(`/d/${lisbon.id}`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
    expect(page.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    const embed = await request(`/e/${lisbon.id}/${lisbon.events[0]?.id ?? ''}`);
    expect(embed.headers.get('content-security-policy')).toContain('frame-ancestors *');
    expect(embed.headers.get('x-frame-options')).toBeNull();
  });

  it('holds back too many reports from one person', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await request('/api/reports', {
        method: 'POST',
        cookie: ben.cookie,
        json: { kind: 'deck', target: `nothing-${String(i)}`, reason: 'spam', note: '' },
      });
      statuses.push(res.status);
      if (res.status === 429) expect(res.headers.get('retry-after')).toBe('3600');
    }
    expect(statuses.slice(0, 10).every((s) => s !== 429)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describe('the API described', () => {
  it('serves OpenAPI 3.1 built from the core schemas', async () => {
    const res = await call('/api/openapi.json');
    const doc = res.body as {
      openapi: string;
      paths: Record<string, unknown>;
      components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
    };
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining(['/api/v1/next', '/api/v1/next.png', '/api/decks', '/api/tokens']),
    );
    expect(Object.keys(doc.components.schemas.Deck?.properties ?? {})).toEqual(
      expect.arrayContaining(['name', 'access', 'events']),
    );
    expect(doc.components.schemas.TokenCreate?.properties).toHaveProperty('scope');
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining(['/api/library/collections', '/api/library/collections/{id}/order']),
    );
    expect(doc.components.schemas.LibraryImage?.properties).toHaveProperty('collectionId');
    expect(doc.components.schemas.CollectionPatch?.properties).toHaveProperty('coverId');
  });

  it('has a page at /api/docs with the Home Assistant example and signature check', async () => {
    const res = await request('/api/docs');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('http://localhost:3000/api/v1/next?deck=YOUR-DECK');
    expect(html).toContain('https://github.com/sayang-studio/daymark-home-assistant');
    expect(html).toContain('Daymark-Signature');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
  });
});

describe('webhooks', () => {
  it('belong to the deck’s owner, with a secret, and refuse local addresses for non-admins', async () => {
    const lisbon = await deck(ana);
    const path = `/api/decks/${lisbon.id}/webhook`;
    expect((await call(path, { cookie: ana.cookie })).body).toBeNull();
    expect(
      (
        await call(path, {
          method: 'PUT',
          cookie: ben.cookie,
          json: { url: 'https://hooks.example.com/a' },
        })
      ).status,
    ).toBe(404);
    expect(
      await call(path, {
        method: 'PUT',
        cookie: ana.cookie,
        json: { url: 'http://192.168.1.20:8123/api/webhook/x' },
      }),
    ).toMatchObject({ status: 400, body: { error: expect.stringContaining('admin') as string } });
    const set = await call(path, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { url: 'https://hooks.example.com/a' },
    });
    const hook = set.body as Webhook;
    expect(hook.secret).toMatch(/^whsec_/);
    expect((await call(path, { cookie: ben.cookie })).status).toBe(404);
    const rotated = (await call(`${path}/secret`, { method: 'POST', cookie: ana.cookie }))
      .body as Webhook;
    expect(rotated.secret).not.toBe(hook.secret);
    expect((await call(path, { method: 'DELETE', cookie: ben.cookie })).status).toBe(404);
    expect((await call(path, { method: 'DELETE', cookie: ana.cookie })).status).toBe(204);
    // An admin may call their own network: Home Assistant at home.
    const own = await deck(admin);
    expect(
      (
        await call(`/api/decks/${own.id}/webhook`, {
          method: 'PUT',
          cookie: admin.cookie,
          json: { url: 'http://homeassistant.local:8123/api/webhook/daymark' },
        })
      ).status,
    ).toBe(200);
  });

  it('sends a signed ping on request and records how it went', async () => {
    const lisbon = await deck(ana);
    const path = `/api/decks/${lisbon.id}/webhook`;
    const hook = (
      await call(path, {
        method: 'PUT',
        cookie: ana.cookie,
        json: { url: 'https://hooks.example.com/a' },
      })
    ).body as Webhook;
    const res = await call(`${path}/test`, { method: 'POST', cookie: ana.cookie });
    expect(res.body).toEqual({ status: 200, error: null });
    const sent = calls[0];
    if (!sent) throw new Error('Nothing was sent');
    const body = await sent.text();
    expect(JSON.parse(body)).toMatchObject({ type: 'ping', deck: { id: lisbon.id }, moment: null });
    const signature = sent.headers.get('daymark-signature') ?? '';
    const t = /t=(\d+)/.exec(signature)?.[1] ?? '';
    const v1 = createHmac('sha256', hook.secret).update(`${t}.${body}`).digest('hex');
    expect(signature).toBe(`t=${String(Math.floor(T0 / 1000))},v1=${v1}`);
    answer = () => new Response('nope', { status: 410 });
    await call(`${path}/test`, { method: 'POST', cookie: ana.cookie });
    expect((await call(path, { cookie: ana.cookie })).body).toMatchObject({
      lastStatus: 410,
      lastError: 'The server answered 410',
    });
  });

  it('post once for each moment that arrives, and not for those before the webhook', async () => {
    const soon = { ...fado, localDateTime: '2027-01-10T12:01', timeZone: 'UTC', headline: 'Soon' };
    const past = { ...soon, localDateTime: '2027-01-10T11:00', headline: 'Before' };
    const lisbon = await deck(ana, {}, [
      soon,
      past,
      { ...soon, headline: 'Hidden', visible: false },
    ]);
    await call(`/api/decks/${lisbon.id}/webhook`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { url: 'https://hooks.example.com/a' },
    });
    const run = (at: number) =>
      sendDueWebhooks({ db, baseUrl: BASE, now: at, fetcher, box, retryAfterMs: 0 });
    expect(await run(T0 + 30_000)).toBe(0);
    expect(await run(T0 + 90_000)).toBe(1);
    expect(await run(T0 + 120_000)).toBe(0);
    expect(calls).toHaveLength(1);
    const payload = JSON.parse(await (calls[0] as Request).text()) as Record<string, unknown>;
    expect(payload).toMatchObject({
      type: 'moment.arrived',
      deck: { id: lisbon.id, name: 'Lisbon' },
      moment: { headline: 'Soon', at: '2027-01-10T12:01:00.000Z', timeZone: 'UTC' },
    });
  });

  it('send moments past one pass’s twenty in the next pass instead of dropping them', async () => {
    const at = (i: number) => ({
      ...fado,
      headline: `Moment ${String(i)}`,
      localDateTime: `2027-01-10T12:${String(i + 1).padStart(2, '0')}`,
      timeZone: 'UTC',
    });
    const lisbon = await deck(
      ana,
      {},
      Array.from({ length: 25 }, (_, i) => at(i)),
    );
    await call(`/api/decks/${lisbon.id}/webhook`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { url: 'https://hooks.example.com/a' },
    });
    const run = (now: number) =>
      sendDueWebhooks({ db, baseUrl: BASE, now, fetcher, box, retryAfterMs: 0 });
    const later = Date.parse('2027-01-10T13:00:00Z');
    expect(await run(later)).toBe(20);
    expect(await run(later + 30_000)).toBe(5);
    expect(await run(later + 60_000)).toBe(0);
    const headlines = await Promise.all(
      calls.map(
        async (r) =>
          (JSON.parse(await r.text()) as { moment: { headline: string } }).moment.headline,
      ),
    );
    expect(new Set(headlines).size).toBe(25);
  });

  it('try a failing server once more, and skip moments more than a day late', async () => {
    const soon = { ...fado, localDateTime: '2027-01-10T12:01', timeZone: 'UTC' };
    const lisbon = await deck(ana, {}, [soon, { ...soon, localDateTime: '2027-01-14T12:00' }]);
    await call(`/api/decks/${lisbon.id}/webhook`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { url: 'https://hooks.example.com/a' },
    });
    answer = () => new Response('busy', { status: 503 });
    // Off for four days: the first moment is too old, the second just arrived.
    const sent = await sendDueWebhooks({
      db,
      baseUrl: BASE,
      now: Date.parse('2027-01-14T12:00:30Z'),
      fetcher,
      box,
      retryAfterMs: 0,
    });
    expect(sent).toBe(1);
    expect(calls).toHaveLength(2);
    expect(
      (await call(`/api/decks/${lisbon.id}/webhook`, { cookie: ana.cookie })).body,
    ).toMatchObject({ lastStatus: 503 });
  });

  it('go to the address and secret as they are at each call, not as they were at the start', async () => {
    const at = (minute: string) => ({
      ...fado,
      headline: `At ${minute}`,
      localDateTime: `2027-01-10T12:${minute}`,
      timeZone: 'UTC',
    });
    const lisbon = await deck(ana, {}, [at('01'), at('02'), at('03')]);
    const hook = `/api/decks/${lisbon.id}/webhook`;
    const set = (url: string) => call(hook, { method: 'PUT', cookie: ana.cookie, json: { url } });
    await set('https://hooks.example.com/a');
    // The owner changes the address during the first call, and removes the webhook in the second.
    answer = async () => {
      if (calls.length === 1) await set('https://hooks.example.com/b');
      else await call(hook, { method: 'DELETE', cookie: ana.cookie });
      return new Response('ok');
    };
    const now = Date.parse('2027-01-10T12:10:00Z');
    await sendDueWebhooks({ db, baseUrl: BASE, now, fetcher, box, retryAfterMs: 0 });
    expect(calls.map((r) => r.url)).toEqual([
      'https://hooks.example.com/a',
      'https://hooks.example.com/b',
    ]);
  });

  it('aren’t tried again at an address removed while the first try failed', async () => {
    const lisbon = await deck(ana, {}, [
      { ...fado, localDateTime: '2027-01-10T12:01', timeZone: 'UTC' },
    ]);
    const hook = `/api/decks/${lisbon.id}/webhook`;
    await call(hook, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { url: 'https://hooks.example.com/a' },
    });
    answer = async () => {
      await call(hook, { method: 'DELETE', cookie: ana.cookie });
      return new Response('busy', { status: 503 });
    };
    const now = Date.parse('2027-01-10T12:02:00Z');
    await sendDueWebhooks({ db, baseUrl: BASE, now, fetcher, box, retryAfterMs: 0 });
    expect(calls).toHaveLength(1);
  });

  it('keep the same delivery on a second try, so a receiver can tell it apart', async () => {
    const soon = { ...fado, localDateTime: '2027-01-10T12:01', timeZone: 'UTC' };
    const lisbon = await deck(ana, {}, [soon]);
    await call(`/api/decks/${lisbon.id}/webhook`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { url: 'https://hooks.example.com/a' },
    });
    answer = () => new Response('busy', { status: 502 });
    const now = Date.parse('2027-01-10T12:02:00Z');
    await sendDueWebhooks({ db, baseUrl: BASE, now, fetcher, box, retryAfterMs: 0 });
    expect(calls).toHaveLength(2);
    const [first, second] = await Promise.all(calls.map((r) => r.text()));
    expect(second).toBe(first);
    expect(calls[1]?.headers.get('daymark-delivery')).toBe(
      calls[0]?.headers.get('daymark-delivery'),
    );
  });

  it('leave out a moment hidden while the ones before it were sent', async () => {
    const lisbon = await deck(ana, {}, [
      { ...fado, localDateTime: '2027-01-10T12:01', timeZone: 'UTC' },
      { ...fado, headline: 'Secret', localDateTime: '2027-01-10T12:02', timeZone: 'UTC' },
      { ...fado, headline: 'Last', localDateTime: '2027-01-10T12:03', timeZone: 'UTC' },
    ]);
    await call(`/api/decks/${lisbon.id}/webhook`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { url: 'https://hooks.example.com/a' },
    });
    const secret = lisbon.events.find((e) => e.headline === 'Secret')?.id ?? '';
    answer = async () => {
      await call(`/api/decks/${lisbon.id}/events/${secret}`, {
        method: 'PATCH',
        cookie: ana.cookie,
        json: { visible: false },
      });
      return new Response('ok');
    };
    const now = Date.parse('2027-01-10T12:10:00Z');
    expect(await sendDueWebhooks({ db, baseUrl: BASE, now, fetcher, box, retryAfterMs: 0 })).toBe(
      2,
    );
    const bodies = await Promise.all(calls.map((r) => r.text()));
    expect(bodies.join()).not.toContain('Secret');
    expect(bodies[1]).toContain('Last');
  });

  it('tell which addresses only an admin may use', () => {
    for (const url of [
      'http://localhost:8123/x',
      'http://localhost.:8123/x',
      'http://homeassistant.local./x',
      'http://127.0.0.1/x',
      'http://10.0.0.2/x',
      'http://172.20.1.1/x',
      'http://192.168.0.1/x',
      'http://169.254.169.254/latest/meta-data',
      'http://[::1]/x',
      'http://[fd00::1]/x',
      'http://homeassistant.local:8123/x',
      'http://nas/x',
    ]) {
      expect(webhookTargetProblem(url, 'user'), url).not.toBeNull();
      expect(webhookTargetProblem(url, 'admin'), url).toBeNull();
    }
    expect(webhookTargetProblem('https://hooks.example.com/x', 'user')).toBeNull();
    expect(webhookTargetProblem('https://user:pw@hooks.example.com/x', 'admin')).not.toBeNull();
    expect(webhookTargetProblem('ftp://hooks.example.com/x', 'admin')).not.toBeNull();
  });

  it('sign as the docs say', async () => {
    const mac = createHmac('sha256', 'whsec_x').update('1700000000.{"a":1}').digest('hex');
    expect(await webhookSignature('whsec_x', '{"a":1}', 1_700_000_000)).toBe(
      `t=1700000000,v1=${mac}`,
    );
  });
});

describe('secrets at rest (M42)', () => {
  const NEW = 'the secret this test Daymark changed to, long enough';
  const stored = () =>
    [
      ...db.all<{ v: string }>(sql`select secret as v from webhooks`),
      ...db.all<{ v: string }>(sql`select auth as v from push_devices`),
      ...db.all<{ v: string }>(sql`select auth as v from reminders where auth is not null`),
    ].map((r) => r.v);

  it('seals a new webhook secret and shows it to its owners opened', async () => {
    const lisbon = await deck(ana);
    const path = `/api/decks/${lisbon.id}/webhook`;
    const put = { method: 'PUT', cookie: ana.cookie, json: { url: 'https://hooks.example.com/a' } };
    const hook = (await call(path, put)).body as Webhook;
    expect(hook.secret).toMatch(/^whsec_/);
    expect(stored()).toHaveLength(1);
    expect(stored()[0]).toMatch(/^dmk1\./);
    expect(stored()[0]).not.toContain(hook.secret.slice(6));
    expect(((await call(path, { cookie: ana.cookie })).body as Webhook).secret).toBe(hook.secret);
    const turned = (await call(`${path}/secret`, { method: 'POST', cookie: ana.cookie }))
      .body as Webhook;
    expect(turned.secret).toMatch(/^whsec_/);
    expect(turned.secret).not.toBe(hook.secret);
  });

  it('seals what a database from before M42 kept as it is, and again after a new secret', async () => {
    const lisbon = await deck(ana, {}, [fado]);
    const path = `/api/decks/${lisbon.id}/webhook`;
    await call(path, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { url: 'https://hooks.example.com/a' },
    });
    // As M29 and M24 stored them: the webhook's secret and browsers' push secrets in plain text.
    db.run(sql`update webhooks set secret = 'whsec_from_before'`);
    db.run(sql`insert into push_devices (id, user_id, endpoint, p256dh, auth, created_at)
      values ('pd1', ${ana.id}, 'https://fcm.googleapis.com/fcm/send/x', 'BKey', 'plain-auth-1', 0)`);
    db.run(sql`insert into reminders (id, deck_id, event_id, user_id, offsets, at_time, by_mail,
      by_push, email, endpoint, p256dh, auth, confirmed, created_at, checked_at)
      values ('r1', ${lisbon.id}, null, null, '["1d"]', '09:00', 0, 1, null,
      'https://fcm.googleapis.com/fcm/send/y', 'BKey', 'plain-auth-2', 1, 0, 0)`);
    // Read as they are until the pass runs.
    expect(((await call(path, { cookie: ana.cookie })).body as Webhook).secret).toBe(
      'whsec_from_before',
    );

    expect(await sealStoredSecrets(db, box)).toEqual({ sealed: 3, unreadable: 0 });
    const sealed = stored();
    expect(sealed.every((v) => v.startsWith('dmk1.'))).toBe(true);
    expect(sealed.join()).not.toMatch(/from_before|plain-auth/);
    expect(
      await Promise.all(
        sealed.map((v, i) => box.open(i === 0 ? 'webhook-secret' : 'push-auth', v)),
      ),
    ).toEqual(['whsec_from_before', 'plain-auth-1', 'plain-auth-2']);
    expect(((await call(path, { cookie: ana.cookie })).body as Webhook).secret).toBe(
      'whsec_from_before',
    );
    // Running it again changes nothing.
    expect(await sealStoredSecrets(db, box)).toEqual({ sealed: 0, unreadable: 0 });
    expect(stored()).toEqual(sealed);

    // A new DAYMARK_SECRET without the old one opens nothing and changes nothing…
    expect(await sealStoredSecrets(db, secretBox(NEW))).toEqual({ sealed: 0, unreadable: 3 });
    expect(stored()).toEqual(sealed);
    // …and with it in DAYMARK_OLD_SECRETS, everything is sealed again under the new one.
    const rotated = secretBox(NEW, [SECRET]);
    expect(await sealStoredSecrets(db, rotated)).toEqual({ sealed: 3, unreadable: 0 });
    const newId = await rotated.keyId();
    expect(stored().every((v) => sealedKeyId(v) === newId)).toBe(true);
    make({ secretBox: secretBox(NEW) });
    expect(((await call(path, { cookie: ana.cookie })).body as Webhook).secret).toBe(
      'whsec_from_before',
    );

    // Under a secret that opens none of it, the panel still opens and says to make a new one.
    make({ secretBox: secretBox('a secret that sealed none of these values at all') });
    const lost = await call(path, { cookie: ana.cookie });
    expect(lost.status).toBe(200);
    expect(lost.body).toMatchObject({
      secret: '',
      lastError: expect.stringContaining('make a new one'),
    });
    expect((await call(`${path}/test`, { method: 'POST', cookie: ana.cookie })).status).toBe(409);
    const remade = await call(`${path}/secret`, { method: 'POST', cookie: ana.cookie });
    expect((remade.body as Webhook).secret).toMatch(/^whsec_/);
  });

  it('still takes a token and a link stored before M42, and peppers the token then', async () => {
    const { secret } = await token(ana, 'read');
    const legacy = createHash('sha256').update(secret).digest('hex');
    db.run(sql`update api_tokens set token_hash = ${legacy}`);
    expect((await call('/api/decks', { token: secret })).status).toBe(200);
    const after = db.all<{ h: string }>(sql`select token_hash as h from api_tokens`);
    expect(after[0]?.h).toMatch(/^h1:[0-9a-f]{64}$/);
    expect((await call('/api/decks', { token: secret })).status).toBe(200);

    const made = await call('/api/admin/invites', {
      method: 'POST',
      cookie: admin.cookie,
      json: { email: null, role: 'user' },
    });
    const link = (made.body as { link: string }).link;
    const invite = link.slice(link.lastIndexOf('/') + 1);
    db.run(
      sql`update invites set token_hash = ${createHash('sha256').update(invite).digest('hex')}`,
    );
    expect((await call(`/api/invites/${invite}`)).status).toBe(200);
    expect((await call(`/api/invites/${invite}x`)).status).toBe(404);

    // A new DAYMARK_SECRET with the old one in DAYMARK_OLD_SECRETS: the token still works.
    make({ secret: NEW, oldSecrets: [SECRET] });
    expect((await call('/api/decks', { token: secret })).status).toBe(200);
    make({ secret: NEW });
    expect((await call('/api/decks', { token: secret })).status).toBe(200);
  });
});

describe('photo search', () => {
  const unsplash = {
    total_pages: 3,
    results: [
      {
        id: 'abc123',
        width: 4000,
        height: 2667,
        alt_description: 'a tram on a hill',
        urls: {
          raw: 'https://images.unsplash.com/photo-1?ixid=x',
          small: 'https://images.unsplash.com/photo-1?w=400',
        },
        links: { html: 'https://unsplash.com/photos/abc123' },
        user: { name: 'Rui Prado', links: { html: 'https://unsplash.com/@ruiprado' } },
      },
      // Not https: dropped.
      {
        id: 'bad',
        width: 1,
        height: 1,
        urls: { raw: 'http://example.com/x', small: 'http://example.com/y' },
        links: { html: 'https://unsplash.com/photos/bad' },
        user: { name: 'X', links: { html: 'https://unsplash.com/@x' } },
      },
    ],
  };
  const pexels = {
    total_results: 30,
    photos: [
      {
        id: 42,
        width: 3000,
        height: 2000,
        url: 'https://www.pexels.com/photo/42/',
        alt: 'Yellow tram',
        photographer: 'Inês Costa',
        photographer_url: 'https://www.pexels.com/@ines',
        src: {
          original: 'https://images.pexels.com/photos/42/a.jpeg',
          medium: 'https://images.pexels.com/photos/42/a.jpeg?h=350',
        },
      },
    ],
  };

  it('is off and invisible without keys', async () => {
    expect((await call('/api/instance')).body).toMatchObject({ photos: [] });
    expect(
      (await call('/api/photos/search?provider=unsplash&q=tram', { cookie: ana.cookie })).status,
    ).toBe(404);
    expect(calls).toHaveLength(0);
    const config = loadConfig({});
    expect(config.photos).toEqual({ unsplash: undefined, pexels: undefined });
  });

  it('searches Unsplash with the key, and credits the photographer as Unsplash asks', async () => {
    make({ photoKeys: { unsplash: 'test-unsplash-key' } });
    answer = () => Response.json(unsplash);
    expect((await call('/api/instance')).body).toMatchObject({ photos: ['unsplash'] });
    expect((await call('/api/photos/search?provider=unsplash&q=tram')).status).toBe(401);
    const res = await call('/api/photos/search?provider=unsplash&q=lisbon%20tram&page=2', {
      cookie: ana.cookie,
    });
    expect(res.status).toBe(200);
    const sent = calls[0] as Request;
    expect(sent.headers.get('authorization')).toBe('Client-ID test-unsplash-key');
    expect(new URL(sent.url).searchParams.get('query')).toBe('lisbon tram');
    const body = res.body as { results: PhotoResult[]; pages: number; page: number };
    expect(body).toMatchObject({ pages: 3, page: 2 });
    expect(body.results).toHaveLength(1);
    expect(body.results[0]).toMatchObject({
      id: 'abc123',
      provider: 'unsplash',
      alt: 'a tram on a hill',
      credit: {
        provider: 'unsplash',
        name: 'Rui Prado',
        url: 'https://unsplash.com/@ruiprado?utm_source=daymark&utm_medium=referral',
        photoUrl: 'https://unsplash.com/photos/abc123?utm_source=daymark&utm_medium=referral',
      },
    });
    expect(body.results[0]?.url).toContain('w=2400');
    // Choosing one tells Unsplash, as its guidelines ask.
    expect(
      (await call('/api/photos/unsplash/abc123/download', { method: 'POST', cookie: ana.cookie }))
        .status,
    ).toBe(204);
    expect(calls.at(-1)?.url).toBe('https://api.unsplash.com/photos/abc123/download');
  });

  it('searches Pexels with the key, and says when a provider is out of searches', async () => {
    make({ photoKeys: { pexels: 'test-pexels-key' } });
    answer = () => Response.json(pexels);
    const res = await call('/api/photos/search?provider=pexels&q=tram', { cookie: ana.cookie });
    expect((calls[0] as Request).headers.get('authorization')).toBe('test-pexels-key');
    expect(res.body).toMatchObject({
      pages: 2,
      results: [
        {
          id: '42',
          provider: 'pexels',
          credit: {
            name: 'Inês Costa',
            url: 'https://www.pexels.com/@ines',
            photoUrl: 'https://www.pexels.com/photo/42/',
          },
        },
      ],
    });
    answer = () => new Response('slow down', { status: 429 });
    expect(
      (await call('/api/photos/search?provider=pexels&q=tram', { cookie: ana.cookie })).status,
    ).toBe(503);
    answer = () => Promise.reject(new Error('offline'));
    expect(
      (await call('/api/photos/search?provider=pexels&q=tram', { cookie: ana.cookie })).status,
    ).toBe(502);
    expect(
      (await call('/api/photos/search?provider=pexels&q=', { cookie: ana.cookie })).status,
    ).toBe(400);
  });

  it('keeps a photograph’s credit on its moment', async () => {
    const credit = {
      provider: 'unsplash',
      name: 'Rui Prado',
      url: 'https://unsplash.com/@ruiprado?utm_source=daymark&utm_medium=referral',
    };
    const lisbon = await deck(ana, { access: 'link', slug: 'lisbon' }, [
      {
        ...fado,
        images: [{ source: { kind: 'url', url: 'https://images.unsplash.com/photo-1' }, credit }],
      },
    ]);
    expect(lisbon.events[0]?.images[0]?.credit).toEqual(credit);
    const page = await (await request('/d/lisbon')).text();
    expect(page).toContain('Rui Prado');
    expect(page).toContain('Unsplash');
  });
});

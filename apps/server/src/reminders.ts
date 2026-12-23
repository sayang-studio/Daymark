// Reminders (M24): members choose theirs in deck settings and the editor; visitors of a deck
// shared by link subscribe with the bell. One pass works out what is due and sends each reminder
// once, by mail or web push. It runs on Node from a timer in main.ts and on Workers from the
// Durable Object's alarm, beside the webhooks (M29).
import {
  DEFAULT_REMINDER_TIME,
  DeckRemindersSchema,
  MomentRemindersSchema,
  PushSubscriptionSchema,
  VisitorRemindersSchema,
  isCovered,
  momentPath,
  nextReminder,
  reminderMessage,
  remindersBetween,
  type Deck,
  type DueReminder,
  type MemberReminders,
  type ReminderOffset,
  REMINDER_CATCH_UP_MS,
  offsetAt,
} from '@daymark/core';
import {
  activeReminders,
  addPushDevice,
  addVisitorReminder,
  cleanUpReminders,
  confirmReminder,
  confirmedVisitor,
  countVisitorReminders,
  deckById,
  deckRole,
  deleteReminder,
  findDeckByRef,
  forgetEndpoint,
  getReminder,
  markReminderChecked,
  setReminderRetry,
  memberContact,
  memberReminders,
  pushDevicesOf,
  removePushDevice,
  setDeckReminders,
  setMomentReminders,
  stopReminder,
  type Db,
  type ReminderRetry,
  type ReminderRow,
  type User,
} from '@daymark/db';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import { addressKey, type AttemptLimiters } from './access';
import type { Mail, Mailer } from './mail';
import { requireRole } from './members';
import { reminderPage, type PageAssets } from './pages';
import { knownPushService, sendPush, type PushTarget, type VapidKeys } from './push';
import type { SecretBox } from './secrets';
import type { Fetcher } from './webhooks';

type Env = { Variables: { user: User } };
type Body = <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;

/** At most this many reminders per subscription in one pass. */
const MAX_PER_PASS = 8;

// Links in reminders: `/r/<id>.<mac>`, signed with the instance secret, so nothing but the
// subscription itself needs keeping and a guessed id opens nothing.
const LINK_KEY = 'daymark-reminder-link';

async function mac(secret: string, id: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`${LINK_KEY}:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(id)));
  let s = '';
  for (const b of sig.slice(0, 18)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_');
}

export async function reminderLink(secret: string, id: string): Promise<string> {
  return `${id}.${await mac(secret, id)}`;
}

/** The subscription a link names, or `null` when the link isn't one Daymark made. */
export async function readReminderLink(secret: string, token: string): Promise<string | null> {
  const dot = token.lastIndexOf('.');
  if (dot < 1) return null;
  const id = token.slice(0, dot);
  const expected = await mac(secret, id);
  const given = token.slice(dot + 1);
  if (given.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0 ? id : null;
}

/** The mail that carries a reminder, with its stop link in the text and in the headers. */
export function reminderMail(
  to: string,
  message: { title: string; body: string },
  momentUrl: string,
  stopUrl: string,
  deckName: string,
): Mail {
  return {
    to,
    subject: message.title,
    text: [
      `${message.title}.`,
      '',
      message.body,
      '',
      `Open it: ${momentUrl}`,
      '',
      '—',
      `You get this from “${deckName}” on Daymark. Stop these reminders: ${stopUrl}`,
    ].join('\n'),
    headers: {
      'List-Unsubscribe': `<${stopUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

/** The mail a visitor gets first: reminders by mail start only from its link. */
export function confirmMail(to: string, deckName: string, link: string): Mail {
  return {
    to,
    subject: `Confirm reminders for ${deckName}`,
    text: [
      `Someone, hopefully you, asked for reminders of “${deckName}” at this address.`,
      '',
      `Open this link to start them: ${link}`,
      '',
      'If you didn’t ask, ignore this mail: nothing is sent, and the address is forgotten in two days.',
    ].join('\n'),
    headers: { 'Auto-Submitted': 'auto-generated' },
  };
}

export type SendOptions = {
  db: Db;
  baseUrl: URL;
  now: number;
  /** Calls to push services; on Node it refuses addresses on a local network. */
  fetcher: Fetcher;
  mailer: Mailer | null;
  vapid: VapidKeys;
  secret: string;
  /** Opens browsers' push secrets, sealed at rest (M42). */
  box: SecretBox;
  /** Who push services may contact about this Daymark: `mailto:` or its address. */
  subject: string;
};

const localDay = (instant: number, zone: string) =>
  new Date(instant + offsetAt(instant, zone)).toISOString().slice(0, 10);

/** How long a reminder that couldn't be sent waits for its second and last try. */
export const RETRY_MS = 10 * 60_000;

/** What a member's moment row borrows from their deck row: the time and the ways to send. */
type Delivery = { at: string; mail: boolean; push: boolean };
const DEFAULT_DELIVERY: Delivery = { at: DEFAULT_REMINDER_TIME, mail: true, push: true };

/** Works out, for each subscription, the moments it covers and how its reminders go out. */
/** Whether a subscription's person sees covered moments: a deck's owners and editors do. */
const coverSight = (db: Db) => (row: ReminderRow) => {
  if (row.userId === null) return false;
  const role = deckRole(db, row.userId, row.deckId);
  return role === 'owner' || role === 'editor';
};

/**
 * What each subscription reminds of, and how. A moment still covered (M25) is left out for
 * visitors and viewers, as in the calendar feed: even a reminder's time would tell its own.
 * `all` keeps it, for whether a visitor's subscription has anything left to send.
 */
function plan(
  rows: ReminderRow[],
  deckOf: (id: string) => Deck | null,
  seesCovered: (row: ReminderRow) => boolean,
  now: number,
) {
  const memberKey = (r: ReminderRow) => `${r.deckId}|${r.userId ?? ''}`;
  const deckRows = new Map<string, ReminderRow>();
  const ownMoments = new Map<string, Set<string>>();
  for (const r of rows) {
    if (r.userId === null) continue;
    if (r.eventId === null) deckRows.set(memberKey(r), r);
    else {
      const set = ownMoments.get(memberKey(r)) ?? new Set<string>();
      set.add(r.eventId);
      ownMoments.set(memberKey(r), set);
    }
  }
  return rows.flatMap((row) => {
    const deck = deckOf(row.deckId);
    // An archived deck (M26) reminds nobody, members included.
    if (!deck || deck.archived) return [];
    let delivery: Delivery = { at: row.atTime, mail: row.byMail, push: row.byPush };
    let events = deck.events;
    if (row.eventId !== null) {
      events = events.filter((e) => e.id === row.eventId);
      if (row.userId !== null) {
        const base = deckRows.get(memberKey(row));
        delivery = base
          ? { at: base.atTime, mail: base.byMail, push: base.byPush }
          : DEFAULT_DELIVERY;
      }
    } else if (row.userId !== null) {
      const own = ownMoments.get(memberKey(row));
      if (own) events = events.filter((e) => !own.has(e.id));
    }
    const all = events;
    if (!seesCovered(row)) events = events.filter((e) => !isCovered(e, now));
    return [{ row, deck, events, all, delivery }];
  });
}

/**
 * Sends the reminders that fell due since each subscription last looked, at most twelve hours
 * back. The mark moves before anything goes out, so a reminder is sent once even if a pass is
 * cut short. What a mail or push service couldn't take is tried once more after `RETRY_MS`, and
 * then given up. A visitor's subscription with no reminder left is then deleted. Returns how many
 * reminders went out.
 */
export async function sendDueReminders(options: SendOptions): Promise<number> {
  const { db, baseUrl, now, fetcher, mailer, vapid, secret, box, subject } = options;
  cleanUpReminders(db, new Date(now));
  const decks = new Map<string, Deck | null>();
  const deckOf = (id: string) => {
    if (!decks.has(id)) decks.set(id, deckById(db, id));
    return decks.get(id) ?? null;
  };
  let sent = 0;
  const seesCovered = coverSight(db);
  for (const { row, deck, events, all, delivery } of plan(
    activeReminders(db),
    deckOf,
    seesCovered,
    now,
  )) {
    const from = Math.max(row.checkedAt.getTime(), now - REMINDER_CATCH_UP_MS);
    // Forgotten before it is tried, as the mark below: once more, however this pass ends.
    const again = row.retry && row.retry.at <= now ? row.retry.failed : [];
    if (again.length > 0) setReminderRetry(db, row.id, null);
    const waits = again.length > 0 ? null : row.retry;
    let due: DueReminder[] = [];
    if (from < now) {
      due = remindersBetween(events, row.offsets, delivery.at, from, now);
      markReminderChecked(db, row.id, new Date(now));
    }
    // After a pause, only the latest reminder of each moment: “tomorrow” makes “a week” moot.
    const latest = new Map<string, { reminder: DueReminder; only: Set<string> | null }>();
    // An item of the day (M34) is news of its own, beside its moment's reminder.
    const keyOf = (moment: string, item?: string | null) => `${moment}:${item ?? ''}`;
    for (const f of again) {
      if (f.instant < now - REMINDER_CATCH_UP_MS) continue;
      const zone = events.find((e) => e.id === f.moment)?.timeZone;
      // Past midnight its “tomorrow” is today.
      if (!zone || localDay(f.instant, zone) !== localDay(now, zone)) continue;
      // Still a reminder of this moment for this time? It may have moved, or been hidden.
      const still = remindersBetween(events, row.offsets, delivery.at, f.instant - 1, f.instant);
      const reminder = still.find((d) => d.moment.id === f.moment && !d.item);
      if (reminder) latest.set(keyOf(f.moment), { reminder, only: new Set(f.to) });
    }
    for (const d of due) latest.set(keyOf(d.moment.id, d.item?.id), { reminder: d, only: null });
    const failed: ReminderRetry['failed'] = [];
    const ref = deck.slug ?? deck.id;
    const stopUrl = new URL(`/r/${await reminderLink(secret, row.id)}`, baseUrl).href;
    for (const { reminder, only } of [...latest.values()].slice(0, MAX_PER_PASS)) {
      const message = reminderMessage(reminder, deck.name);
      const momentUrl = new URL(momentPath(ref, reminder.moment.id), baseUrl).href;
      const payload = {
        ...message,
        url: momentUrl,
        stop: stopUrl,
        tag: `${row.id}:${reminder.moment.id}${reminder.item ? `:${reminder.item.id}` : ''}`,
      };
      const missed: string[] = [];
      const push = async (stored: PushTarget) => {
        if (only && !only.has(stored.endpoint)) return false;
        let target: PushTarget;
        try {
          target = { ...stored, auth: await box.open('push-auth', stored.auth) };
        } catch {
          return false;
        }
        let result = await sendPush({ fetcher, target, payload, keys: vapid, subject, now });
        // “In 15 minutes” is only true now, so an item's second try comes straight away.
        if (result === 'failed' && reminder.item) {
          result = await sendPush({ fetcher, target, payload, keys: vapid, subject, now });
        }
        if (result === 'gone') forgetEndpoint(db, target.endpoint);
        if (result === 'failed') missed.push(target.endpoint);
        return result === 'sent';
      };
      const mail = async (to: string) => {
        if (!mailer || (only && !only.has('mail'))) return false;
        try {
          await mailer.send(reminderMail(to, message, momentUrl, stopUrl, deck.name));
          return true;
        } catch (error) {
          // The error may carry the address; say only that it failed.
          console.error(
            'A reminder mail couldn’t be sent',
            error instanceof Error ? error.name : '',
          );
          missed.push('mail');
          return false;
        }
      };
      const results: boolean[] = [];
      if (row.userId === null) {
        if (row.email) results.push(await mail(row.email));
        if (row.endpoint && row.p256dh && row.auth) {
          results.push(await push({ endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth }));
        }
      } else {
        const contact = memberContact(db, row.userId);
        if (!contact || contact.disabled) continue;
        if (delivery.mail) results.push(await mail(contact.email));
        if (delivery.push) {
          for (const device of pushDevicesOf(db, row.userId)) results.push(await push(device));
        }
      }
      sent += results.filter(Boolean).length;
      if (missed.length > 0 && !only && !reminder.item) {
        failed.push({
          moment: reminder.moment.id,
          instant: reminder.instant,
          to: missed,
        });
      }
    }
    if (failed.length > 0) {
      const all = [...(waits?.failed ?? []), ...failed];
      setReminderRetry(db, row.id, { at: now + RETRY_MS, failed: all });
    }
    if (failed.length > 0 || waits) continue;
    // A visitor's address is kept no longer than their reminders need it.
    if (row.userId === null && nextReminder(all, row.offsets, delivery.at, now) === null) {
      deleteReminder(db, row.id);
    }
  }
  return sent;
}

/** When the next reminder of any subscription goes out, for the Durable Object's alarm. */
export function nextReminderAt(db: Db, now: number): number | null {
  const decks = new Map<string, Deck | null>();
  const deckOf = (id: string) => {
    if (!decks.has(id)) decks.set(id, deckById(db, id));
    return decks.get(id) ?? null;
  };
  const seen = new Map<string, number | null>();
  let soonest: number | null = null;
  for (const { row, events, delivery } of plan(activeReminders(db), deckOf, coverSight(db), now)) {
    const key = `${row.deckId}|${row.eventId ?? ''}|${row.userId ?? ''}|${row.offsets.join()}|${delivery.at}`;
    if (!seen.has(key)) seen.set(key, nextReminder(events, row.offsets, delivery.at, now));
    // Never in the past, so an alarm that couldn't clear it doesn't ring without end.
    const retry = row.retry && Math.max(row.retry.at, now + 60_000);
    if (retry && (soonest === null || retry < soonest)) soonest = retry;
    const next = seen.get(key) ?? null;
    if (next !== null && (soonest === null || next < soonest)) soonest = next;
  }
  return soonest;
}

/** A deck a visitor may subscribe to: enabled, shared by link and not archived (M26). */
const subscribable = (deck: Deck | undefined): deck is Deck =>
  !!deck && deck.enabled && deck.access === 'link' && !deck.archived;

export type ReminderApiOptions = {
  db: Db;
  baseUrl: URL;
  now: () => number;
  mailer: Mailer | null;
  vapid: VapidKeys;
  secret: string;
  /** Seals browsers' push secrets before they are stored (M42). */
  box: SecretBox;
  body: Body;
};

/** A member's reminders: `/api/decks/:deck/reminders…` and their browsers, `/api/push-devices`. */
export function memberReminderApi({ db, now, mailer, vapid, box, body }: ReminderApiOptions) {
  const api = new Hono<Env>();
  const notFound = () => new HTTPException(404, { message: 'Not found' });

  const view = (c: Context<Env>): MemberReminders => {
    const role = requireRole(db, c, 'viewer');
    const user = c.get('user');
    const deckId = c.req.param('deck') ?? '';
    const own = memberReminders(db, user.id, deckId);
    if (!own) throw notFound();
    return {
      ...own,
      email: mailer ? user.email : null,
      devices: pushDevicesOf(db, user.id).length,
      publicKey: vapid.publicKey,
      visitors: role === 'owner' ? countVisitorReminders(db, deckId) : null,
    };
  };

  api.get('/decks/:deck/reminders', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(view(c));
  });
  api.put('/decks/:deck/reminders', async (c) => {
    const prefs = await body(c, DeckRemindersSchema);
    requireRole(db, c, 'viewer');
    if (!setDeckReminders(db, c.get('user').id, c.req.param('deck'), prefs, new Date(now()))) {
      throw notFound();
    }
    return c.json(view(c));
  });
  api.put('/decks/:deck/reminders/:event', async (c) => {
    const { offsets } = await body(c, MomentRemindersSchema);
    requireRole(db, c, 'viewer');
    const ok = setMomentReminders(
      db,
      c.get('user').id,
      c.req.param('deck'),
      c.req.param('event'),
      offsets,
      new Date(now()),
    );
    if (!ok) throw notFound();
    return c.json(view(c));
  });

  api.put('/push-devices', async (c) => {
    const sub = await body(c, PushSubscriptionSchema);
    if (!knownPushService(sub.endpoint)) {
      throw new HTTPException(400, { message: 'This browser’s push service isn’t supported' });
    }
    const auth = await box.seal('push-auth', sub.keys.auth);
    addPushDevice(db, c.get('user').id, { ...sub, keys: { ...sub.keys, auth } });
    return c.body(null, 204);
  });
  api.post('/push-devices/remove', async (c) => {
    const { endpoint } = await body(c, z.object({ endpoint: z.string().max(1000) }).strict());
    removePushDevice(db, c.get('user').id, endpoint);
    return c.body(null, 204);
  });
  return api;
}

/**
 * The bell on a deck shared by link: `POST /api/public/decks/:ref/reminders`. It answers the same
 * for a deck that isn't shared as for one that doesn't exist.
 */
export function visitorReminderApi({
  db,
  baseUrl,
  now,
  mailer,
  secret,
  box,
  body,
  limits,
  visitorIp,
}: ReminderApiOptions & { limits: AttemptLimiters; visitorIp: (c: Context) => string }) {
  const api = new Hono();
  // Ten subscriptions per visitor in a quarter of an hour; mail asks are fewer still.
  const tries = limits('reminder', 10);
  const mails = limits('reminder-mail-from', 3, 60 * 60 * 1000);
  // And an address gets a few such mails a day, from every deck and visitor together.
  const perAddress = limits('reminder-mail-to', 3, 24 * 60 * 60 * 1000);

  api.post('/decks/:ref/reminders', async (c) => {
    c.header('Cache-Control', 'no-store');
    const input = await body(c, VisitorRemindersSchema);
    const found = findDeckByRef(db, c.req.param('ref'));
    const deck = found?.deck;
    if (!subscribable(deck)) return c.json({ error: 'Not found' }, 404);
    if (input.moment && !deck.events.some((e) => e.id === input.moment && e.visible)) {
      return c.json({ error: 'Not found' }, 404);
    }
    const ip = addressKey(visitorIp(c));
    if (!(await tries.take(ip))) {
      return c.json({ error: 'Too many tries. Wait a little.' }, 429);
    }
    const t = new Date(now());
    const offsets: ReminderOffset[] = input.offsets;
    const chosen = input.moment ? deck.events.filter((e) => e.id === input.moment) : deck.events;
    if (nextReminder(chosen, offsets, DEFAULT_REMINDER_TIME, t.getTime()) === null) {
      return c.json({ error: 'Those reminders have passed. Choose a sooner one.' }, 422);
    }
    if (input.by === 'push') {
      if (!knownPushService(input.subscription.endpoint)) {
        return c.json({ error: 'This browser’s push service isn’t supported' }, 400);
      }
      const row = addVisitorReminder(db, {
        deckId: deck.id,
        eventId: input.moment,
        offsets,
        atTime: DEFAULT_REMINDER_TIME,
        target: {
          endpoint: input.subscription.endpoint,
          p256dh: input.subscription.keys.p256dh,
          auth: await box.seal('push-auth', input.subscription.keys.auth),
        },
        confirmed: true,
        now: t,
      });
      if (!row) return c.json({ error: 'This deck can’t take more reminders' }, 409);
      return c.json({ link: await reminderLink(secret, row.id) }, 201);
    }
    if (!mailer) return c.json({ error: 'Not found' }, 404);
    if (!(await mails.take(ip))) {
      return c.json({ error: 'Too many tries. Wait a little.' }, 429);
    }
    const email = input.email.toLowerCase();
    // Someone else typing a subscribed address must not swap its reminders for a pending ask.
    if (confirmedVisitor(db, deck.id, email)) return c.json({ sent: true }, 202);
    // Past its limit the answer is the same, and nothing is sent.
    if (!(await perAddress.take(email))) return c.json({ sent: true }, 202);
    const row = addVisitorReminder(db, {
      deckId: deck.id,
      eventId: input.moment,
      offsets,
      atTime: DEFAULT_REMINDER_TIME,
      target: { email },
      confirmed: false,
      now: t,
    });
    if (!row) {
      await perAddress.release(email);
      return c.json({ error: 'This deck can’t take more reminders' }, 409);
    }
    const link = new URL(`/r/${await reminderLink(secret, row.id)}`, baseUrl).href;
    try {
      await mailer.send(confirmMail(input.email, deck.name, link));
    } catch {
      deleteReminder(db, row.id);
      await perAddress.release(email);
      return c.json({ error: 'The mail couldn’t be sent. Try again later.' }, 502);
    }
    // The link stays in the mail: a page that knew it could start mail to any address.
    return c.json({ sent: true }, 202);
  });

  // The bell's Stop, for a browser that kept its link.
  api.post('/reminders/stop', async (c) => {
    const { link } = await body(c, z.object({ link: z.string().max(200) }).strict());
    const id = await readReminderLink(secret, link);
    if (id) stopReminder(db, id);
    return c.body(null, 204);
  });
  return api;
}

/** The page every reminder links to: confirm a visitor's mail, or stop reminders. */
export function reminderPages({
  db,
  baseUrl,
  now,
  secret,
  assets,
}: {
  db: Db;
  baseUrl: URL;
  now: () => number;
  secret: string;
  assets: PageAssets;
}) {
  const app = new Hono();
  const headers = (c: Context) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('Referrer-Policy', 'no-referrer');
  };
  const find = async (c: Context) => {
    const id = await readReminderLink(secret, c.req.param('token') ?? '');
    return id ? getReminder(db, id) : null;
  };
  const deckLink = (ref: string) => new URL(`/d/${encodeURIComponent(ref)}`, baseUrl).pathname;

  // Opening the link changes nothing: mail scanners open links too.
  app.get('/r/:token', async (c) => {
    headers(c);
    const found = await find(c);
    if (!found) {
      return c.html(
        reminderPage({
          eyebrow: 'Daymark',
          title: 'No reminders here',
          text: 'These reminders were stopped already, or the link is incomplete.',
          action: null,
          assets,
        }),
        404,
      );
    }
    const { row, deckName } = found;
    const pending = row.userId === null && !row.confirmed;
    return c.html(
      reminderPage({
        eyebrow: deckName,
        title: pending ? 'Start these reminders?' : 'Stop these reminders?',
        text: pending
          ? `You asked for reminders of “${deckName}” at ${row.email ?? 'this address'}.`
          : row.userId === null
            ? 'Stopping deletes where they were sent from this deck’s reminders.'
            : 'Stopping turns off your reminders for this deck. You can turn them on again in its settings.',
        action: {
          path: c.req.path,
          button: pending ? 'Start reminders' : 'Stop reminders',
          do: pending ? 'confirm' : 'stop',
        },
        assets,
      }),
    );
  });

  app.post('/r/:token', async (c) => {
    headers(c);
    const origin = c.req.header('origin');
    // A one-click unsubscribe (RFC 8058) comes from the mail program, without an Origin.
    if ((origin && origin !== baseUrl.origin) || c.req.header('sec-fetch-site') === 'cross-site') {
      return c.text('Cross-site request refused', 403);
    }
    const found = await find(c);
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    if (found && form.do === 'confirm' && found.row.userId === null && !found.row.confirmed) {
      confirmReminder(db, found.row.id, new Date(now()));
      return c.html(
        reminderPage({
          eyebrow: found.deckName,
          title: 'Reminders are on',
          text: 'Each one has a link to stop them.',
          action: null,
          link: { href: deckLink(found.deckRef), label: 'Open the deck' },
          assets,
        }),
      );
    }
    if (found) stopReminder(db, found.row.id);
    return c.html(
      reminderPage({
        eyebrow: found?.deckName ?? 'Daymark',
        title: 'No more reminders',
        text:
          found?.row.userId === null || !found
            ? 'Your address is gone from this deck’s reminders.'
            : 'Your reminders for this deck are off.',
        action: null,
        ...(found ? { link: { href: deckLink(found.deckRef), label: 'Open the deck' } } : {}),
        assets,
      }),
    );
  });
  return app;
}

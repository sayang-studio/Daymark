// M24: members' reminders, the bell's subscriptions, the stop page and the sender. Push
// services and mail are fakes.
import { secretBox } from './secrets';
import { webcrypto } from 'node:crypto';

import type { Deck, MemberReminders } from '@daymark/core';
import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { sql } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createApp, type AppOptions } from './app';
import { createAuth, type Auth } from './auth';
import { joining } from './test-accounts';
import type { Mail, Mailer } from './mail';
import { base64url, makeVapidKeys, type VapidKeys } from './push';
import {
  RETRY_MS,
  nextReminderAt,
  readReminderLink,
  reminderLink,
  sendDueReminders,
} from './reminders';
import type { Fetcher } from './webhooks';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
const T0 = Date.parse('2027-01-10T12:00:00Z');

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let clock = T0;
let vapid: VapidKeys;
let ana: Who;
let ben: Who;
let mails: Mail[] = [];
let pushes: Request[] = [];
let pushStatus = 201;
/** How many pushes fail with a 503 before the push service answers `pushStatus` again. */
let pushFailures = 0;
const mailer: Mailer = {
  send: (mail) => {
    mails.push(mail);
    return Promise.resolve();
  },
};
const fetcher: Fetcher = (request) => {
  pushes.push(request);
  if (pushFailures > 0) {
    pushFailures--;
    return Promise.resolve(new Response(null, { status: 503 }));
  }
  return Promise.resolve(new Response(null, { status: pushStatus }));
};

function make(options: Partial<AppOptions> = {}) {
  app = createApp({
    db,
    auth,
    baseUrl: BASE,
    mode: 'multi-user',
    now: () => clock,
    secret: SECRET,
    vapid,
    mailer,
    ...options,
  });
}

async function request(
  path: string,
  init: { method?: string; json?: unknown; cookie?: string; origin?: string; form?: string } = {},
) {
  const headers: Record<string, string> = { origin: init.origin ?? BASE.origin };
  if (init.cookie) headers.cookie = init.cookie;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  if (init.form !== undefined) headers['content-type'] = 'application/x-www-form-urlencoded';
  return app.request(path, {
    method: init.method ?? 'GET',
    headers,
    ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
    ...(init.form !== undefined ? { body: init.form } : {}),
  });
}
async function call(path: string, init: Parameters<typeof request>[1] = {}) {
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

/** A browser's push subscription, with real keys so messages can be encrypted for it. */
async function subscription(endpoint = 'https://fcm.googleapis.com/fcm/send/visitor') {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const raw = new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey));
  return {
    endpoint,
    expirationTime: null,
    keys: {
      p256dh: base64url(raw),
      auth: base64url(webcrypto.getRandomValues(new Uint8Array(16))),
    },
  };
}

const mira = {
  localDateTime: '2027-02-14T15:00',
  timeZone: 'Europe/Copenhagen',
  headline: 'Mira turns 7',
};
async function deck(who: Who, patch: Record<string, unknown> = { access: 'link' }) {
  const made = await call('/api/decks', {
    method: 'POST',
    cookie: who.cookie,
    json: { name: 'Winter', events: [mira, { ...mira, headline: 'Secret', visible: false }] },
  });
  const d = made.body as Deck;
  return (await call(`/api/decks/${d.id}`, { method: 'PATCH', cookie: who.cookie, json: patch }))
    .body as Deck;
}

const send = (now = clock, options: { mailer?: Mailer | null } = {}) =>
  sendDueReminders({
    db,
    baseUrl: BASE,
    now,
    fetcher,
    mailer: options.mailer === undefined ? mailer : options.mailer,
    vapid,
    secret: SECRET,
    box: secretBox(SECRET),
    subject: BASE.origin,
  });

beforeAll(async () => {
  vapid = await makeVapidKeys();
});

beforeEach(async () => {
  clock = T0;
  mails = [];
  pushes = [];
  pushStatus = 201;
  pushFailures = 0;
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user', rateLimit: false });
  make();
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
});
afterEach(() => close());

describe('members’ reminders', () => {
  it('are each member’s own, and a stranger gets 404', async () => {
    const d = await deck(ana);
    const path = `/api/decks/${d.id}/reminders`;
    const empty = (await call(path, { cookie: ana.cookie })).body as MemberReminders;
    expect(empty).toEqual({
      deck: null,
      moments: {},
      email: 'ana@example.com',
      devices: 0,
      publicKey: vapid.publicKey,
      visitors: 0,
    });
    const prefs = { offsets: ['week', 'day'], time: '08:30', mail: true, push: false };
    const set = await call(path, { method: 'PUT', cookie: ana.cookie, json: prefs });
    expect((set.body as MemberReminders).deck).toEqual(prefs);
    expect((await call(path, { cookie: ben.cookie })).status).toBe(404);
    expect((await call(path, { method: 'PUT', cookie: ben.cookie, json: prefs })).status).toBe(404);
  });

  it('let viewers choose theirs, and only owners see how many visitors subscribed', async () => {
    const d = await deck(ana);
    db.run(sql`insert into deck_members (deck_id, user_id, role, position, created_at)
      values (${d.id}, ${ben.id}, 'viewer', 0, 0)`);
    const path = `/api/decks/${d.id}/reminders`;
    const prefs = { offsets: ['today'], time: '09:00', mail: false, push: true };
    const set = await call(path, { method: 'PUT', cookie: ben.cookie, json: prefs });
    expect(set.status).toBe(200);
    expect((set.body as MemberReminders).visitors).toBeNull();
  });

  it('let a moment choose its own, and refuse a moment of another deck', async () => {
    const d = await deck(ana);
    const other = await deck(ana);
    const id = d.events[0]?.id ?? '';
    const res = await call(`/api/decks/${d.id}/reminders/${id}`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { offsets: ['month'] },
    });
    expect((res.body as MemberReminders).moments).toEqual({ [id]: ['month'] });
    const wrong = await call(`/api/decks/${other.id}/reminders/${id}`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { offsets: [] },
    });
    expect(wrong.status).toBe(404);
  });

  it('keep a member’s browsers only for known push services', async () => {
    const sub = await subscription('https://fcm.googleapis.com/fcm/send/ana');
    expect(
      (await call('/api/push-devices', { method: 'PUT', cookie: ana.cookie, json: sub })).status,
    ).toBe(204);
    const bad = await subscription('https://10.0.0.5/push');
    expect(
      (await call('/api/push-devices', { method: 'PUT', cookie: ana.cookie, json: bad })).status,
    ).toBe(400);
    const d = await deck(ana);
    expect(
      ((await call(`/api/decks/${d.id}/reminders`, { cookie: ana.cookie })).body as MemberReminders)
        .devices,
    ).toBe(1);
    await call('/api/push-devices/remove', {
      method: 'POST',
      cookie: ana.cookie,
      json: { endpoint: sub.endpoint },
    });
    expect(
      ((await call(`/api/decks/${d.id}/reminders`, { cookie: ana.cookie })).body as MemberReminders)
        .devices,
    ).toBe(0);
  });

  it('go out once by mail and to every device, at the chosen local time', async () => {
    const d = await deck(ana);
    await call('/api/push-devices', {
      method: 'PUT',
      cookie: ana.cookie,
      json: await subscription(),
    });
    await call(`/api/decks/${d.id}/reminders`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { offsets: ['week'], time: '08:30', mail: true, push: true },
    });
    // A week before 14 February, at 08:30 in Copenhagen (UTC+1).
    const due = Date.parse('2027-02-07T07:30:00Z');
    expect(nextReminderAt(db, T0)).toBe(due);
    expect(await send(due - 1)).toBe(0);
    expect(await send(due)).toBe(2);
    expect(await send(due + 30_000)).toBe(0);
    expect(mails).toHaveLength(1);
    expect(mails[0]?.to).toBe('ana@example.com');
    expect(mails[0]?.subject).toBe('A week until Mira turns 7');
    expect(mails[0]?.text).toContain(`http://localhost:3000/d/${d.id}/${d.events[0]?.id ?? ''}`);
    expect(mails[0]?.headers?.['List-Unsubscribe']).toMatch(/^<http:\/\/localhost:3000\/r\//);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]?.url).toBe('https://fcm.googleapis.com/fcm/send/visitor');
  });

  it('send again only what failed, unless it no longer holds', async () => {
    const d = await deck(ana);
    await call('/api/push-devices', {
      method: 'PUT',
      cookie: ana.cookie,
      json: await subscription(),
    });
    await call(`/api/decks/${d.id}/reminders`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { offsets: ['week', 'day'], time: '08:30', mail: true, push: true },
    });
    const down: Mailer = { send: () => Promise.reject(new Error('busy')) };
    const week = Date.parse('2027-02-07T07:30:00Z');
    expect(await send(week, { mailer: down })).toBe(1);
    expect(nextReminderAt(db, week)).toBe(week + RETRY_MS);
    // The phone had its notification; only the mail goes again.
    expect(await send(week + RETRY_MS)).toBe(1);
    expect(mails.map((m) => m.subject)).toEqual(['A week until Mira turns 7']);
    expect(pushes).toHaveLength(1);

    // Moved a month on before the second try: “tomorrow” would be wrong.
    const day = Date.parse('2027-02-13T07:30:00Z');
    await send(day, { mailer: down });
    await call(`/api/decks/${d.id}/events/${d.events[0]?.id ?? ''}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { localDateTime: '2027-03-14T15:00' },
    });
    expect(await send(day + RETRY_MS)).toBe(0);
    expect(mails).toHaveLength(1);
  });

  it('go again after new choices are saved, not on another day, and are forgotten in time', async () => {
    const d = await deck(ana);
    const choose = (time: string, offsets = ['week', 'day']) =>
      call(`/api/decks/${d.id}/reminders`, {
        method: 'PUT',
        cookie: ana.cookie,
        json: { offsets, time, mail: true, push: true },
      });
    const down: Mailer = { send: () => Promise.reject(new Error('busy')) };
    const waiting = () => db.get<{ retry: string | null }>(sql`select retry from reminders`)?.retry;
    await choose('08:30');
    const week = Date.parse('2027-02-07T07:30:00Z');
    await send(week, { mailer: down });
    clock = week + 60_000;
    await choose('08:30', ['week', 'day', 'today']);
    expect(await send(week + RETRY_MS)).toBe(1);
    expect(mails.map((m) => m.subject)).toEqual(['A week until Mira turns 7']);

    // At five to midnight “tomorrow” is right; five past, it is today.
    await choose('23:55', ['day']);
    const late = Date.parse('2027-02-13T22:55:00Z');
    await send(late, { mailer: down });
    expect(waiting()).toBeTruthy();
    expect(await send(late + RETRY_MS)).toBe(0);
    expect(mails).toHaveLength(1);

    // An archived deck sends nothing, so nothing would clear what waits but time.
    await choose('08:30', ['today']);
    const today = Date.parse('2027-02-14T07:30:00Z');
    await send(today, { mailer: down });
    db.run(sql`update decks set archived_at = ${today}`);
    await send(today + RETRY_MS);
    expect(waiting()).toBeTruthy();
    await send(today + 13 * 3600_000);
    expect(waiting()).toBeNull();
  });

  it('never repeat “In 15 minutes” later than it is true', async () => {
    const made = await call('/api/decks', {
      method: 'POST',
      cookie: ana.cookie,
      json: {
        name: 'Wedding',
        events: [
          {
            ...mira,
            headline: 'Wedding day',
            programme: { items: [{ id: 'c', time: '15:00', title: 'Ceremony', remind: true }] },
          },
        ],
      },
    });
    const id = (made.body as Deck).id;
    await call('/api/push-devices', {
      method: 'PUT',
      cookie: ana.cookie,
      json: await subscription(),
    });
    await call(`/api/decks/${id}/reminders`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { offsets: ['today'], time: '08:30', mail: false, push: true },
    });
    await send(Date.parse('2027-02-14T07:30:00Z'));
    pushes.length = 0;
    pushFailures = 1;
    // Straight away once more, as ten minutes on it would no longer be true.
    const lead = Date.parse('2027-02-14T13:45:00Z');
    expect(await send(lead)).toBe(1);
    expect(pushes).toHaveLength(2);
    pushFailures = 9;
    expect(await send(lead + RETRY_MS)).toBe(0);
    expect(pushes).toHaveLength(2);
  });

  it('follow a moment’s own choice over the deck’s, and never mention hidden moments', async () => {
    const d = await deck(ana);
    const id = d.events[0]?.id ?? '';
    const path = `/api/decks/${d.id}/reminders`;
    await call(path, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { offsets: ['week'], time: '09:00', mail: true, push: false },
    });
    await call(`${path}/${id}`, { method: 'PUT', cookie: ana.cookie, json: { offsets: ['day'] } });
    await send(Date.parse('2027-02-07T08:00:00Z'));
    expect(mails).toEqual([]);
    await send(Date.parse('2027-02-13T08:00:00Z'));
    expect(mails.map((m) => m.subject)).toEqual(['Tomorrow: Mira turns 7']);
    expect(mails.some((m) => m.text.includes('Secret'))).toBe(false);
  });

  it('leave a covered moment out for visitors until its reveal, not for its owners', async () => {
    const made = await call('/api/decks', {
      method: 'POST',
      cookie: ana.cookie,
      json: {
        name: 'Winter',
        events: [
          { ...mira, reveal: { localDateTime: '2027-02-10T09:00', timeZone: 'Europe/Copenhagen' } },
        ],
      },
    });
    const d = made.body as Deck;
    await call(`/api/decks/${d.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { access: 'link' },
    });
    await call(`/api/decks/${d.id}/reminders`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { offsets: ['week'], time: '09:00', mail: true, push: false },
    });
    await call(`/api/public/decks/${d.id}/reminders`, {
      method: 'POST',
      json: {
        by: 'push',
        subscription: await subscription(),
        offsets: ['week', 'day'],
        moment: null,
      },
    });
    await send(Date.parse('2027-02-07T08:00:00Z'));
    expect(mails.map((m) => m.subject)).toEqual(['A week until Mira turns 7']);
    expect(pushes).toHaveLength(0);
    // Revealed by the day before: the visitor's reminder goes, and then nothing is left.
    await send(Date.parse('2027-02-13T08:00:00Z'));
    expect(pushes).toHaveLength(1);
    expect(
      db.get<{ n: number }>(sql`select count(*) as n from reminders where user_id is null`)?.n,
    ).toBe(0);
  });

  it('aren’t sent for a pause longer than twelve hours, and only the latest of a moment', async () => {
    const d = await deck(ana);
    await call(`/api/decks/${d.id}/reminders`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { offsets: ['week', 'day', 'today'], time: '09:00', mail: true, push: false },
    });
    await send(Date.parse('2027-02-13T19:00:00Z'));
    expect(mails.map((m) => m.subject)).toEqual(['Tomorrow: Mira turns 7']);
  });

  it('stop from the link in a reminder', async () => {
    const d = await deck(ana);
    await call(`/api/decks/${d.id}/reminders`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { offsets: ['week'], time: '09:00', mail: true, push: false },
    });
    await send(Date.parse('2027-02-07T08:00:00Z'));
    const link = /\/r\/(\S+)/.exec(mails[0]?.text ?? '')?.[1] ?? '';
    const page = await request(`/r/${link}`);
    expect(await page.text()).toContain('Stop these reminders?');
    // Opening the link alone changes nothing.
    expect(
      ((await call(`/api/decks/${d.id}/reminders`, { cookie: ana.cookie })).body as MemberReminders)
        .deck,
    ).not.toBeNull();
    const stopped = await request(`/r/${link}`, { method: 'POST', form: 'do=stop' });
    expect(await stopped.text()).toContain('No more reminders');
    expect(
      ((await call(`/api/decks/${d.id}/reminders`, { cookie: ana.cookie })).body as MemberReminders)
        .deck,
    ).toBeNull();
  });
});

describe('the bell', () => {
  it('end with nothing sent, no visitor kept and no bell once the deck is archived', async () => {
    const d = await deck(ana);
    await call(`/api/decks/${d.id}/reminders`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { offsets: ['week'], time: '09:00', mail: true, push: false },
    });
    await call(`/api/public/decks/${d.id}/reminders`, {
      method: 'POST',
      json: { by: 'push', subscription: await subscription(), offsets: ['week'], moment: null },
    });
    // Archived while a moment is still ahead: a deck can't be, but its moments may change after.
    db.run(sql`update decks set archived_at = ${T0} where id = ${d.id}`);
    expect(await send(Date.parse('2027-02-07T08:00:00Z'))).toBe(0);
    expect(mails).toEqual([]);
    expect(pushes).toHaveLength(0);
    expect(
      db.get<{ n: number }>(sql`select count(*) as n from reminders where user_id is null`)?.n,
    ).toBe(0);
    expect(await (await request(`/d/${d.id}`)).text()).not.toContain('data-remind-sheet');
    const again = await call(`/api/public/decks/${d.id}/reminders`, {
      method: 'POST',
      json: { by: 'push', subscription: await subscription(), offsets: ['week'], moment: null },
    });
    expect(again.status).toBe(404);
  });

  it('shows on decks shared by link, not on private or password decks', async () => {
    const shared = await deck(ana);
    expect(await (await request(`/d/${shared.id}`)).text()).toContain('data-remind-sheet');
    const priv = await deck(ana, { access: 'private' });
    expect(await (await request(`/d/${priv.id}`, { cookie: ana.cookie })).text()).not.toContain(
      'data-remind-sheet',
    );
    const pw = await deck(ana, { access: 'password', password: 'snowflakes' });
    expect(await (await request(`/d/${pw.id}`, { cookie: ana.cookie })).text()).not.toContain(
      'data-remind-sheet',
    );
  });

  it('offers mail only when this Daymark can send it', async () => {
    const d = await deck(ana);
    expect(await (await request(`/d/${d.id}`)).text()).toContain('Or email me');
    make({ mailer: null });
    expect(await (await request(`/d/${d.id}`)).text()).not.toContain('Or email me');
    const res = await call(`/api/public/decks/${d.id}/reminders`, {
      method: 'POST',
      json: { by: 'mail', email: 'guest@example.com', offsets: ['day'], moment: null },
    });
    expect(res.status).toBe(404);
  });

  it('subscribes a browser to a deck shared by link, and nothing else', async () => {
    const d = await deck(ana);
    const path = `/api/public/decks/${d.id}/reminders`;
    const sub = await subscription();
    const ok = await call(path, {
      method: 'POST',
      json: { by: 'push', subscription: sub, offsets: ['day'], moment: d.events[0]?.id },
    });
    expect(ok.status).toBe(201);
    expect(await readReminderLink(SECRET, (ok.body as { link: string }).link)).toBeTruthy();

    const hidden = await call(path, {
      method: 'POST',
      json: { by: 'push', subscription: sub, offsets: ['day'], moment: d.events[1]?.id },
    });
    expect(hidden.status).toBe(404);
    const elsewhere = await call(path, {
      method: 'POST',
      json: {
        by: 'push',
        subscription: await subscription('https://198.51.100.7/x'),
        offsets: ['day'],
        moment: null,
      },
    });
    expect(elsewhere.status).toBe(400);
    const priv = await deck(ana, { access: 'private' });
    const refused = await call(`/api/public/decks/${priv.id}/reminders`, {
      method: 'POST',
      json: { by: 'push', subscription: sub, offsets: ['day'], moment: null },
    });
    expect(refused.status).toBe(404);
    const cross = await call(path, {
      method: 'POST',
      origin: 'https://evil.example',
      json: { by: 'push', subscription: sub, offsets: ['day'], moment: null },
    });
    expect(cross.status).toBe(403);
  });

  it('sends a visitor’s push reminders, then forgets the browser after the last one', async () => {
    const d = await deck(ana);
    await call(`/api/public/decks/${d.id}/reminders`, {
      method: 'POST',
      json: { by: 'push', subscription: await subscription(), offsets: ['week'], moment: null },
    });
    const count = () => db.get<{ n: number }>(sql`select count(*) as n from reminders`)?.n;
    expect(count()).toBe(1);
    expect(await send(Date.parse('2027-02-07T08:00:00Z'))).toBe(1);
    expect(count()).toBe(0);
  });

  it('sends a push that failed again ten minutes later, once, then gives it up', async () => {
    const d = await deck(ana);
    const subscribe = async () =>
      call(`/api/public/decks/${d.id}/reminders`, {
        method: 'POST',
        json: { by: 'push', subscription: await subscription(), offsets: ['week'], moment: null },
      });
    const kept = () => db.get<{ n: number }>(sql`select count(*) as n from reminders`)?.n;
    const due = Date.parse('2027-02-07T08:00:00Z');
    await subscribe();
    pushFailures = 1;
    expect(await send(due)).toBe(0);
    // It was the last one, but the browser is kept until it has been tried again.
    expect(kept()).toBe(1);
    expect(nextReminderAt(db, due)).toBe(due + RETRY_MS);
    expect(await send(due + 30_000)).toBe(0);
    expect(pushes).toHaveLength(1);
    expect(await send(due + RETRY_MS)).toBe(1);
    expect(pushes).toHaveLength(2);
    expect(kept()).toBe(0);

    await subscribe();
    pushFailures = 9;
    expect(await send(due)).toBe(0);
    expect(await send(due + RETRY_MS)).toBe(0);
    expect(await send(due + 2 * RETRY_MS)).toBe(0);
    expect(pushes).toHaveLength(4);
    expect(kept()).toBe(0);
  });

  it('forgets a browser its push service says is gone', async () => {
    const d = await deck(ana);
    await call(`/api/public/decks/${d.id}/reminders`, {
      method: 'POST',
      json: {
        by: 'push',
        subscription: await subscription(),
        offsets: ['week', 'day'],
        moment: null,
      },
    });
    pushStatus = 410;
    expect(await send(Date.parse('2027-02-07T08:00:00Z'))).toBe(0);
    expect(db.get<{ n: number }>(sql`select count(*) as n from reminders`)?.n).toBe(0);
  });

  it('asks a visitor to confirm their mail first, from a link only the mail carries', async () => {
    const d = await deck(ana);
    const res = await call(`/api/public/decks/${d.id}/reminders`, {
      method: 'POST',
      json: { by: 'mail', email: 'Guest@Example.com', offsets: ['week'], moment: null },
    });
    expect(res).toEqual({ status: 202, body: { sent: true } });
    expect(mails[0]?.to).toBe('Guest@Example.com');
    const link = /\/r\/(\S+)/.exec(mails[0]?.text ?? '')?.[1] ?? '';
    // Not confirmed: it isn't sent, and after two days the address is gone.
    expect(
      db.get<{ n: number }>(sql`select count(*) as n from reminders where confirmed = 1`)?.n,
    ).toBe(0);

    clock = T0 + 86_400_000;
    expect(await (await request(`/r/${link}`)).text()).toContain('Start these reminders?');
    expect(
      await (await request(`/r/${link}`, { method: 'POST', form: 'do=confirm' })).text(),
    ).toContain('Reminders are on');
    // Its only reminder goes out, none is left, and the address goes.
    expect(await send(Date.parse('2027-02-07T08:00:00Z'))).toBe(1);
    expect(mails[1]?.to).toBe('guest@example.com');
    expect(db.get<{ n: number }>(sql`select count(*) as n from reminders`)?.n).toBe(0);
  });

  it('keeps a confirmed address’s reminders when someone types it again', async () => {
    const d = await deck(ana);
    const ask = () =>
      call(`/api/public/decks/${d.id}/reminders`, {
        method: 'POST',
        json: { by: 'mail', email: 'guest@example.com', offsets: ['week'], moment: null },
      });
    await ask();
    const link = /\/r\/(\S+)/.exec(mails[0]?.text ?? '')?.[1] ?? '';
    await request(`/r/${link}`, { method: 'POST', form: 'do=confirm' });
    // The same answer as a first ask, but no mail and nothing changed.
    expect(await ask()).toEqual({ status: 202, body: { sent: true } });
    expect(mails).toHaveLength(1);
    expect(
      db.get<{ n: number }>(sql`select count(*) as n from reminders where confirmed = 1`)?.n,
    ).toBe(1);
  });

  it('mails one address a few times a day, from however many visitors, answering alike', async () => {
    const d = await deck(ana);
    const ask = async (ip: string) => {
      const res = await app.request(`/api/public/decks/${d.id}/reminders`, {
        method: 'POST',
        headers: {
          origin: BASE.origin,
          'content-type': 'application/json',
          'x-forwarded-for': ip,
        },
        body: JSON.stringify({
          by: 'mail',
          email: 'stranger@example.com',
          offsets: ['week'],
          moment: null,
        }),
      });
      return { status: res.status, body: (await res.json()) as unknown };
    };
    for (let i = 1; i <= 5; i++) {
      expect(await ask(`203.0.113.${String(i)}`)).toEqual({ status: 202, body: { sent: true } });
    }
    const mailed = () => mails.filter((m) => m.to === 'stranger@example.com');
    expect(mailed()).toHaveLength(3);

    // The count is in the database: a server that starts again gives none back, a day does.
    make();
    clock += 23 * 3600_000;
    await ask('203.0.113.6');
    expect(mailed()).toHaveLength(3);
    clock += 3600_000;
    await ask('203.0.113.7');
    expect(mailed()).toHaveLength(4);
  });

  it('doesn’t count a mail that couldn’t be sent against its address', async () => {
    const d = await deck(ana);
    const ask = () =>
      call(`/api/public/decks/${d.id}/reminders`, {
        method: 'POST',
        json: { by: 'mail', email: 'visitor@example.com', offsets: ['week'], moment: null },
      });
    make({ mailer: { send: () => Promise.reject(new Error('The mail service is down')) } });
    for (let i = 0; i < 3; i++) expect((await ask()).status).toBe(502);
    clock += 61 * 60 * 1000;
    make();
    mails = [];
    expect((await ask()).status).toBe(202);
    expect(mails).toHaveLength(1);
  });

  it('refuses reminders that have all passed', async () => {
    const d = await deck(ana);
    clock = Date.parse('2027-02-10T12:00:00Z');
    const res = await call(`/api/public/decks/${d.id}/reminders`, {
      method: 'POST',
      json: {
        by: 'push',
        subscription: await subscription(),
        offsets: ['month', 'week'],
        moment: null,
      },
    });
    expect(res.status).toBe(422);
    expect(db.get<{ n: number }>(sql`select count(*) as n from reminders`)?.n).toBe(0);
  });

  it('forgets a visitor’s mail never confirmed within two days', async () => {
    const d = await deck(ana);
    await call(`/api/public/decks/${d.id}/reminders`, {
      method: 'POST',
      json: { by: 'mail', email: 'guest@example.com', offsets: ['week'], moment: null },
    });
    await send(T0 + 3 * 86_400_000);
    expect(db.get<{ n: number }>(sql`select count(*) as n from reminders`)?.n).toBe(0);
  });

  it('sends confirmed mail with a stop link that works in one click', async () => {
    const d = await deck(ana);
    await call(`/api/public/decks/${d.id}/reminders`, {
      method: 'POST',
      json: { by: 'mail', email: 'guest@example.com', offsets: ['week', 'day'], moment: null },
    });
    const link = /\/r\/(\S+)/.exec(mails[0]?.text ?? '')?.[1] ?? '';
    await request(`/r/${link}`, { method: 'POST', form: 'do=confirm' });
    await send(Date.parse('2027-02-07T08:00:00Z'));
    expect(mails[1]?.subject).toBe('A week until Mira turns 7');
    // A mail program's one-click unsubscribe (RFC 8058) posts without an Origin.
    const res = await app.request(`/r/${link}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
    expect(res.status).toBe(200);
    expect(db.get<{ n: number }>(sql`select count(*) as n from reminders`)?.n).toBe(0);
  });

  it('forgets visitors the moment the deck stops being shared by link', async () => {
    const d = await deck(ana);
    await call(`/api/public/decks/${d.id}/reminders`, {
      method: 'POST',
      json: { by: 'push', subscription: await subscription(), offsets: ['week'], moment: null },
    });
    await call(`/api/decks/${d.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { access: 'private' },
    });
    expect(db.get<{ n: number }>(sql`select count(*) as n from reminders`)?.n).toBe(0);
  });

  it('stops from the bell with the link the browser kept', async () => {
    const d = await deck(ana);
    const ok = await call(`/api/public/decks/${d.id}/reminders`, {
      method: 'POST',
      json: { by: 'push', subscription: await subscription(), offsets: ['week'], moment: null },
    });
    await call('/api/public/reminders/stop', {
      method: 'POST',
      json: { link: (ok.body as { link: string }).link },
    });
    expect(db.get<{ n: number }>(sql`select count(*) as n from reminders`)?.n).toBe(0);
  });
});

describe('reminder links', () => {
  it('can’t be made up or altered', async () => {
    const link = await reminderLink(SECRET, 'abc');
    expect(await readReminderLink(SECRET, link)).toBe('abc');
    expect(await readReminderLink(SECRET, `x${link}`)).toBeNull();
    expect(await readReminderLink('another secret that is long enough', link)).toBeNull();
    expect((await request('/r/abc.nope')).status).toBe(404);
  });

  it('refuse a stop posted from another site', async () => {
    const link = await reminderLink(SECRET, 'abc');
    const res = await request(`/r/${link}`, {
      method: 'POST',
      origin: 'https://evil.example',
      form: 'do=stop',
    });
    expect(res.status).toBe(403);
  });
});

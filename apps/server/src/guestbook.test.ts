// M32: the guest book. Two switches, both off by default; only people signed in react and greet;
// greetings wait for an owner or editor; covered moments (M25) take nothing and give nothing away.
import type { DeckGuestBook, GuestPost, MemberDeck, PublicGuestBook } from '@daymark/core';
import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import { MAX_WAITING } from './guestbook';
import { addToDeck, joining } from './test-accounts';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
/** 5 December 2026, noon in Copenhagen. */
const NOW = Date.parse('2026-12-05T11:00:00Z');
/** Anything of the covered moment's own. */
const HIDDEN = /SECRET|2027-02-14/;

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let admin: Who;
let ana: Who;
let ben: Who;
let cy: Who;
let deckId = '';
let lakeId = '';
let surpriseId = '';

async function request(
  path: string,
  init: { method?: string; json?: unknown; cookie?: string; token?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (!init.token) headers.origin = BASE.origin;
  if (init.cookie) headers.cookie = init.cookie;
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, {
    method: init.method ?? 'GET',
    headers,
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
  });
}
async function call<T>(path: string, init: Parameters<typeof request>[1] = {}) {
  const res = await request(path, init);
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T, raw: text };
}

async function signUp(email: string, name: string): Promise<Who> {
  const via = await joining(auth, db, email, name, PASSWORD);
  const res = await request(via.path, { method: 'POST', json: via.json });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .find((c) => c.startsWith('daymark.session_token='));
  if (!cookie) throw new Error(`Sign-up failed: ${String(res.status)}`);
  const me = (await (await request('/api/me', { cookie })).json()) as User;
  return { ...me, cookie };
}

const settings = (patch: Record<string, unknown>) =>
  call('/api/settings', { method: 'PATCH', cookie: admin.cookie, json: patch });
const deckPatch = (who: Who, patch: Record<string, unknown>) =>
  call<MemberDeck>(`/api/decks/${deckId}`, { method: 'PATCH', cookie: who.cookie, json: patch });
const book = (who?: Who) =>
  call<PublicGuestBook>(`/d/${deckId}/guestbook.json`, who ? { cookie: who.cookie } : {});
const greet = (who: Who, text: string, moment = lakeId) =>
  call<GuestPost>(`/api/guestbook/${deckId}/${moment}/greetings`, {
    method: 'POST',
    cookie: who.cookie,
    json: { text },
  });
const react = (who: Who, reaction: string, moment = lakeId) =>
  call(`/api/guestbook/${deckId}/${moment}/reaction`, {
    method: 'PUT',
    cookie: who.cookie,
    json: { reaction },
  });
const queue = (who: Who) =>
  call<DeckGuestBook>(`/api/decks/${deckId}/guestbook`, { cookie: who.cookie });

async function openGuestBook(autoApprove = false) {
  expect((await settings({ guestBooks: true })).status).toBe(200);
  expect((await deckPatch(ana, { guestBook: { on: true, autoApprove } })).status).toBe(200);
}

beforeEach(async () => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user', rateLimit: false });
  app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', now: () => NOW });
  admin = await signUp('root@example.com', 'Root');
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
  cy = await signUp('cy@example.com', 'Cy');
  const made = await call<MemberDeck>('/api/decks', {
    method: 'POST',
    cookie: ana.cookie,
    json: {
      name: 'Summer',
      events: [
        {
          headline: 'Lake house weekend',
          localDateTime: '2026-12-24T18:00',
          timeZone: 'Europe/Copenhagen',
        },
        {
          headline: 'SECRET trip to Lisbon',
          localDateTime: '2027-02-14T09:00',
          timeZone: 'Europe/Lisbon',
          reveal: { localDateTime: '2026-12-18T07:00', timeZone: 'Europe/Copenhagen' },
        },
      ],
    },
  });
  deckId = made.body.id;
  lakeId = made.body.events.find((e) => !e.reveal)?.id ?? '';
  surpriseId = made.body.events.find((e) => e.reveal)?.id ?? '';
  expect((await deckPatch(ana, { access: 'link' })).status).toBe(200);
});
afterEach(() => close());

describe('switches', () => {
  it('is closed until the instance and the deck both allow it', async () => {
    expect((await book()).status).toBe(404);
    // The deck's owners can't open one while the instance doesn't allow guest books.
    expect((await deckPatch(ana, { guestBook: { on: true, autoApprove: false } })).status).toBe(
      400,
    );
    expect((await settings({ guestBooks: true })).status).toBe(200);
    expect((await book()).status).toBe(404);
    expect((await greet(ben, 'Hello')).status).toBe(404);
    // Only owners set it, not editors.
    addToDeck(db, deckId, 'cy@example.com', 'editor');
    expect((await deckPatch(cy, { guestBook: { on: true, autoApprove: false } })).status).toBe(403);
    expect((await deckPatch(ana, { guestBook: { on: true, autoApprove: false } })).status).toBe(
      200,
    );
    expect((await book()).status).toBe(200);
  });

  it('hides everything at once when either is switched off, and deletes nothing', async () => {
    await openGuestBook(true);
    expect((await greet(ben, 'Hello')).status).toBe(201);
    await settings({ guestBooks: false });
    expect((await book()).status).toBe(404);
    expect((await greet(ben, 'Again')).status).toBe(404);
    // The deck's editors still see what was left.
    expect((await queue(ana)).body.posts).toHaveLength(1);
    await settings({ guestBooks: true });
    await deckPatch(ana, { guestBook: { on: false, autoApprove: true } });
    expect((await book()).status).toBe(404);
    await deckPatch(ana, { guestBook: { on: true, autoApprove: true } });
    expect((await book()).body.moments[lakeId]?.greetings).toHaveLength(1);
  });
});

describe('who may write', () => {
  beforeEach(() => openGuestBook());

  it('shows visitors the approved greetings and asks them to sign in', async () => {
    const anyone = await book();
    expect(anyone.body).toMatchObject({
      signedIn: false,
      signIn: `/app/guestbook/${deckId}`,
      canReport: false,
    });
    const refused = await call(`/api/guestbook/${deckId}/${lakeId}/greetings`, {
      method: 'POST',
      json: { text: 'Hi' },
    });
    expect(refused.status).toBe(401);
  });

  it('takes no access token', async () => {
    const made = await call<{ secret: string }>('/api/tokens', {
      method: 'POST',
      cookie: ben.cookie,
      json: { name: 'Script', scope: 'write', expiresInDays: null },
    });
    const res = await call(`/api/guestbook/${deckId}/${lakeId}/greetings`, {
      method: 'POST',
      token: made.body.secret,
      json: { text: 'From a script' },
    });
    expect(res.status).toBe(403);
  });

  it('lets nobody write on a deck they can’t open', async () => {
    await deckPatch(ana, { access: 'private' });
    expect((await book(ben)).status).toBe(404);
    expect((await greet(ben, 'Hello')).status).toBe(404);
    expect((await react(ben, 'love')).status).toBe(404);
    await deckPatch(ana, { access: 'password', password: 'sesame123' });
    expect((await book(ben)).status).toBe(404);
    expect((await greet(ben, 'Hello')).status).toBe(404);
  });

  it('lets a member of a private deck write on it', async () => {
    await deckPatch(ana, { access: 'private' });
    addToDeck(db, deckId, 'ben@example.com', 'viewer');
    expect((await greet(ben, 'From the family')).status).toBe(201);
    expect((await book(ben)).body.canReport).toBe(false);
  });
});

describe('approval', () => {
  it('keeps a greeting waiting for the owner, seen only by its writer', async () => {
    await openGuestBook();
    const made = await greet(ben, '  See you at the lake  ');
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ status: 'pending', text: 'See you at the lake' });
    expect((await book()).body.moments[lakeId]?.greetings).toEqual([]);
    expect((await book(cy)).body.moments[lakeId]?.greetings).toEqual([]);
    expect((await book(ben)).body.moments[lakeId]?.greetings).toEqual([
      expect.objectContaining({ mine: true, status: 'pending', name: 'Ben' }),
    ]);
    // A viewer can't decide; an editor can.
    addToDeck(db, deckId, 'cy@example.com', 'viewer');
    expect((await queue(cy)).status).toBe(403);
    const decided = await call<GuestPost>(`/api/decks/${deckId}/guestbook/${made.body.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { status: 'approved' },
    });
    expect(decided.body.status).toBe('approved');
    expect((await book()).body.moments[lakeId]?.greetings).toEqual([
      expect.objectContaining({ text: 'See you at the lake', mine: false }),
    ]);
    // Hidden again: gone for everyone but its writer.
    await call(`/api/decks/${deckId}/guestbook/${made.body.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { status: 'hidden' },
    });
    expect((await book()).body.moments[lakeId]?.greetings).toEqual([]);
  });

  it('shows a greeting at once when the deck says so', async () => {
    await openGuestBook(true);
    expect((await greet(ben, 'Hello')).body.status).toBe('approved');
    expect((await book()).body.moments[lakeId]?.greetings).toHaveLength(1);
  });

  it('lets its writer delete a greeting, and no other visitor', async () => {
    await openGuestBook(true);
    const made = await greet(ben, 'Oops');
    const path = `/api/guestbook/${deckId}/greetings/${made.body.id}`;
    expect((await call(path, { method: 'DELETE', cookie: cy.cookie })).status).toBe(404);
    expect((await call(path, { method: 'DELETE', cookie: ben.cookie })).status).toBe(204);
    expect((await book()).body.moments[lakeId]?.greetings).toEqual([]);
  });

  it('limits what one person leaves waiting', async () => {
    await openGuestBook();
    for (let i = 0; i < MAX_WAITING; i++)
      expect((await greet(ben, `Note ${String(i)}`)).status).toBe(201);
    expect((await greet(ben, 'One more')).status).toBe(429);
    expect((await greet(cy, 'Mine')).status).toBe(201);
  });

  it('refuses an empty or too long greeting', async () => {
    await openGuestBook();
    expect((await greet(ben, '   ')).status).toBe(400);
    expect((await greet(ben, 'x'.repeat(281))).status).toBe(400);
  });
});

describe('reactions', () => {
  it('keeps one per person per moment, counted for everyone', async () => {
    await openGuestBook();
    expect((await react(ben, 'love')).status).toBe(204);
    expect((await react(ben, 'cheers')).status).toBe(204);
    expect((await react(cy, 'cheers')).status).toBe(204);
    expect((await react(cy, 'balloons')).status).toBe(400);
    const anyone = (await book()).body.moments[lakeId];
    expect(anyone?.reactions).toMatchObject({ love: 0, cheers: 2 });
    expect(anyone?.mine).toBeNull();
    expect((await book(ben)).body.moments[lakeId]?.mine).toBe('cheers');
    await call(`/api/guestbook/${deckId}/${lakeId}/reaction`, {
      method: 'DELETE',
      cookie: ben.cookie,
    });
    expect((await book()).body.moments[lakeId]?.reactions.cheers).toBe(1);
  });

  it('can be taken back by the one who left it, also once the guest book is closed', async () => {
    await openGuestBook();
    await react(ben, 'love');
    await react(cy, 'love');
    await deckPatch(ana, { guestBook: { on: false, autoApprove: true } });
    expect((await react(ben, 'cheers')).status).toBe(404);
    const gone = await call(`/api/guestbook/${deckId}/${lakeId}/reaction`, {
      method: 'DELETE',
      cookie: ben.cookie,
    });
    expect(gone.status).toBe(204);
    // The same answer for a moment that isn't there, and only ever one's own reaction.
    const none = await call(`/api/guestbook/${deckId}/${surpriseId}x/reaction`, {
      method: 'DELETE',
      cookie: ben.cookie,
    });
    expect(none.status).toBe(204);
    expect((await queue(ana)).body.reactions[lakeId]).toMatchObject({ love: 1, cheers: 0 });
  });

  it('leave the counts with a disabled account, and come back with it', async () => {
    await openGuestBook();
    await react(ben, 'love');
    await react(cy, 'love');
    const disable = (disabled: boolean) =>
      db.run(sql`update users set banned = ${disabled ? 1 : 0} where id = ${cy.id}`);
    disable(true);
    expect((await book()).body.moments[lakeId]?.reactions.love).toBe(1);
    expect((await queue(ana)).body.reactions[lakeId]?.love).toBe(1);
    disable(false);
    expect((await book()).body.moments[lakeId]?.reactions.love).toBe(2);
  });
});

describe('covered moments', () => {
  it('take no reactions or greetings and give nothing away', async () => {
    await openGuestBook(true);
    expect((await greet(ben, 'Peek', surpriseId)).status).toBe(404);
    expect((await react(ben, 'love', surpriseId)).status).toBe(404);
    for (const who of [undefined, ben, ana]) {
      const r = await book(who);
      expect(Object.keys(r.body.moments)).toEqual([lakeId]);
      expect(r.raw).not.toMatch(HIDDEN);
      expect(r.raw).not.toContain(surpriseId);
    }
  });

  it('takes the guest book of a hidden moment with it', async () => {
    await openGuestBook(true);
    await greet(ben, 'Shown');
    await call(`/api/decks/${deckId}/events/${lakeId}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { visible: false },
    });
    expect((await book()).body.moments).toEqual({});
    expect((await greet(ben, 'Again')).status).toBe(404);
  });
});

describe('the deck page', () => {
  it('carries no greeting in its own HTML', async () => {
    await openGuestBook(true);
    await greet(ben, 'A WORD FOR THE PAGE');
    const page = await request(`/d/${deckId}`);
    const html = await page.text();
    expect(html).not.toContain('A WORD FOR THE PAGE');
    expect(html).toContain('data-guestbook');
    const kiosk = await (await request(`/d/${deckId}?kiosk`)).text();
    expect(kiosk).not.toContain('data-guestbook');
  });
});

describe('reports (M38)', () => {
  const report = (who: Who, target: string) =>
    call('/api/reports', {
      method: 'POST',
      cookie: who.cookie,
      json: { kind: 'greeting', target, reason: 'abuse' },
    });
  const act = (target: string, action: string) =>
    call(`/api/admin/reports/greeting/${target}`, {
      method: 'POST',
      cookie: admin.cookie,
      json: { action },
    });

  it('takes a visitor’s report of an approved greeting, once, and never a member’s', async () => {
    await openGuestBook(true);
    const greeting = (await greet(ben, 'Rude words')).body;
    expect((await book(cy)).body.canReport).toBe(true);
    const target = await call<{ greeting: { text: string; name: string } }>(
      `/api/reports/greeting/${greeting.id}`,
      { cookie: cy.cookie },
    );
    expect(target.body.greeting).toEqual({ text: 'Rude words', name: 'Ben' });
    expect((await report(cy, greeting.id)).status).toBe(201);
    expect((await report(cy, greeting.id)).status).toBe(409);
    expect((await report(ana, greeting.id)).status).toBe(409);
    expect((await book(ana)).body.canReport).toBe(false);
  });

  it('keeps a password deck’s greetings behind its gate for reporting too (M46)', async () => {
    await openGuestBook(true);
    const greeting = (await greet(ben, 'Behind the gate')).body;
    await deckPatch(ana, { access: 'password', password: 'sesame123' });
    const form = () =>
      call(`/api/reports/greeting/${greeting.id}`, { cookie: cy.cookie }).then((r) => r.status);
    expect(await form()).toBe(404);
    expect((await report(cy, greeting.id)).status).toBe(404);
    // Past the gate, the cookie reaches the report form and the report.
    const unlock = await app.request(`/d/${deckId}`, {
      method: 'POST',
      headers: {
        origin: BASE.origin,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'password=sesame123',
    });
    const cookies = unlock.headers.getSetCookie();
    const gate = cookies.find((c) => c.includes('Path=/api/reports')) ?? '';
    expect(gate).not.toBe('');
    const both = `${cy.cookie}; ${gate.split(';')[0] ?? ''}`;
    const passed = await call(`/api/reports/greeting/${greeting.id}`, { cookie: both });
    expect(passed.status).toBe(200);
    expect(
      (
        await call('/api/reports', {
          method: 'POST',
          cookie: both,
          json: { kind: 'greeting', target: greeting.id, reason: 'abuse' },
        })
      ).status,
    ).toBe(201);
  });

  it('refuses a report of a greeting that doesn’t show', async () => {
    await openGuestBook();
    const waiting = (await greet(ben, 'Still waiting')).body;
    expect((await report(cy, waiting.id)).status).toBe(404);
    expect((await call(`/api/reports/greeting/${waiting.id}`, { cookie: cy.cookie })).status).toBe(
      404,
    );
  });

  it('lets an admin hide a reported greeting, or disable its writer', async () => {
    await openGuestBook(true);
    const first = (await greet(ben, 'First rude words')).body;
    const second = (await greet(ben, 'Second rude words')).body;
    await report(cy, first.id);
    await report(cy, second.id);
    const queue = await call<{ open: { kind: string; greeting: { text: string } | null }[] }>(
      '/api/admin/reports',
      { cookie: admin.cookie },
    );
    expect(queue.body.open.map((g) => g.greeting?.text).sort()).toEqual([
      'First rude words',
      'Second rude words',
    ]);
    expect((await act(first.id, 'disable')).status).toBe(400);
    expect((await act(first.id, 'hide')).status).toBe(204);
    expect((await book()).body.moments[lakeId]?.greetings.map((g) => g.text)).toEqual([
      'Second rude words',
    ]);
    expect((await act(second.id, 'ban')).status).toBe(204);
    expect((await book()).body.moments[lakeId]?.greetings).toEqual([]);
    expect((await call('/api/admin/reports', { cookie: admin.cookie })).body).toMatchObject({
      open: [],
    });
  });
});

// M23: shared decks. Every deck, event and image route answers to the deck's members, by role,
// and to nobody else: a stranger and a removed member get exactly what a missing deck gets.
import type { ApiToken, DeckEvent, DeckMember, MemberDeck } from '@daymark/core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { folderStore, type ObjectStore } from '@daymark/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import { joining } from './test-accounts';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
const T0 = Date.parse('2027-01-10T12:00:00Z');

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let admin: Who;
let ana: Who;
let ben: Who;
let cy: Who;
let dir: string;
let store: ObjectStore;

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
async function call(path: string, init: Parameters<typeof request>[1] = {}) {
  const res = await request(path, init);
  const text = await res.text();
  const parse = (): unknown => {
    try {
      return text ? (JSON.parse(text) as unknown) : null;
    } catch {
      return text;
    }
  };
  return { status: res.status, body: parse() };
}

const sessionOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .find((c) => c.startsWith('daymark.session_token='));

async function signUp(email: string, name: string): Promise<Who> {
  const via = await joining(auth, db, email, name, PASSWORD);
  const res = await request(via.path, {
    method: 'POST',
    json: via.json,
  });
  const cookie = sessionOf(res);
  if (!cookie) throw new Error(`Sign-up failed: ${String(res.status)}`);
  const me = (await (await request('/api/me', { cookie })).json()) as User;
  return { ...me, cookie };
}

beforeEach(async () => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  dir = mkdtempSync(join(tmpdir(), 'daymark-shared-'));
  store = folderStore(dir);
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user', rateLimit: false });
  app = createApp({
    db,
    auth,
    baseUrl: BASE,
    mode: 'multi-user',
    now: () => T0,
    store,
    renderCard: () => Promise.resolve(new Uint8Array([0xff, 0xd8, 0xff])),
  });
  admin = await signUp('admin@example.com', 'Admin');
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
  cy = await signUp('cy@example.com', 'Cy');
});
afterEach(() => {
  close();
  rmSync(dir, { recursive: true, force: true });
});

const party = {
  localDateTime: '2027-02-21T19:00',
  timeZone: 'Europe/Copenhagen',
  headline: 'The party',
};

/** Ana's private deck with one moment. */
async function anasDeck() {
  const made = await call('/api/decks', {
    method: 'POST',
    cookie: ana.cookie,
    json: { name: 'Ida’s 30th', events: [party] },
  });
  expect(made.status).toBe(201);
  const deck = made.body as MemberDeck;
  const event = deck.events[0];
  if (!event) throw new Error('no event');
  return { deck, event };
}

/**
 * Ana adds someone by email: an invitation, here without mail a link (2026-12-22), which the
 * person, when they have an account, opens signed in to join.
 */
async function addMember(
  deckId: string,
  email: string,
  role: 'owner' | 'editor' | 'viewer',
  by: Who = ana,
) {
  const res = await call(`/api/decks/${deckId}/members`, {
    method: 'POST',
    cookie: by.cookie,
    json: { email, role },
  });
  const who = [ana, ben, cy, admin].find((w) => w.email === email);
  const link = (res.body as { link?: string | null } | null)?.link;
  if (res.status === 201 && who && link) {
    const token = new URL(link).pathname.split('/').pop() ?? '';
    expect((await call(`/api/join/${token}`, { method: 'POST', cookie: who.cookie })).status).toBe(
      200,
    );
  }
  return res;
}

async function token(who: Who, scope: 'read' | 'write') {
  const res = await call('/api/tokens', {
    method: 'POST',
    cookie: who.cookie,
    json: { name: 'Frame', scope, expiresInDays: null },
  });
  return (res.body as { token: ApiToken; secret: string }).secret;
}

/** Every route that reads or changes one deck, with a body where it needs one. */
function deckRoutes(deckId: string, eventId: string) {
  const d = `/api/decks/${deckId}`;
  return [
    { method: 'GET', path: d },
    { method: 'PATCH', path: d, json: { name: 'Taken' } },
    { method: 'DELETE', path: d },
    { method: 'POST', path: `${d}/duplicate` },
    { method: 'GET', path: `${d}/export` },
    { method: 'GET', path: `${d}/views` },
    { method: 'POST', path: `${d}/events`, json: party },
    { method: 'PUT', path: `${d}/events/order`, json: { ids: [eventId] } },
    { method: 'PATCH', path: `${d}/events/${eventId}`, json: { headline: 'Taken' } },
    { method: 'DELETE', path: `${d}/events/${eventId}` },
    { method: 'POST', path: `${d}/events/${eventId}/duplicate` },
    { method: 'GET', path: `${d}/webhook` },
    { method: 'PUT', path: `${d}/webhook`, json: { url: 'https://hooks.example.com/x' } },
    { method: 'GET', path: `${d}/members` },
    { method: 'POST', path: `${d}/members`, json: { email: 'cy@example.com', role: 'owner' } },
    { method: 'POST', path: `${d}/invites`, json: { role: 'owner' } },
  ];
}

/** Every public address of one deck and its moment. */
function publicRoutes(deckId: string, eventId: string) {
  const d = `/d/${deckId}`;
  return [
    d,
    `${d}/${eventId}`,
    `${d}/card.jpg`,
    `${d}/${eventId}/card.jpg`,
    `${d}/manifest.webmanifest`,
    `${d}/icon-192.png`,
    `${d}/calendar.ics`,
    `${d}/calendar/${eventId}.ics`,
    `/api/v1/next?deck=${deckId}`,
    `/api/v1/next.txt?deck=${deckId}`,
  ];
}

async function expectNothingFor(who: Who, deckId: string, eventId: string) {
  for (const route of deckRoutes(deckId, eventId)) {
    const res = await call(route.path, { ...route, cookie: who.cookie });
    expect(res.status, `${route.method} ${route.path}`).toBe(404);
  }
  for (const path of publicRoutes(deckId, eventId)) {
    const res = await request(path, { cookie: who.cookie });
    expect(res.status, path).toBe(404);
  }
  const list = (await call('/api/decks', { cookie: who.cookie })).body as MemberDeck[];
  expect(list.map((d) => d.id)).not.toContain(deckId);
  const mine = await call('/api/v1/next', { cookie: who.cookie });
  expect(JSON.stringify(mine.body)).not.toContain('The party');
}

describe('a private deck', () => {
  it('answers a stranger exactly like a missing deck, everywhere', async () => {
    const { deck, event } = await anasDeck();
    await expectNothingFor(ben, deck.id, event.id);
    // Admins are strangers to other people's decks outside the admin screens.
    await expectNothingFor(admin, deck.id, event.id);
  });

  it('opens to every member, viewer included, on every public address', async () => {
    const { deck, event } = await anasDeck();
    expect((await addMember(deck.id, 'cy@example.com', 'viewer')).status).toBe(201);
    for (const path of publicRoutes(deck.id, event.id)) {
      const res = await request(path, { cookie: cy.cookie });
      expect(res.status, path).toBe(path.includes('icon') ? 302 : 200);
      // Nothing a member opens is kept by a shared cache.
      if (path.includes('card.jpg')) expect(res.headers.get('cache-control')).toContain('private');
    }
    const page = await (await request(`/d/${deck.id}`, { cookie: cy.cookie })).text();
    expect(page).toContain('Only its members can see this deck: it is private.');
    // A member's look isn't a visit.
    const views = await call(`/api/decks/${deck.id}/views`, { cookie: ana.cookie });
    expect(JSON.stringify(views.body)).not.toContain('"views":1');
  });

  it('closes to a removed member at once', async () => {
    const { deck, event } = await anasDeck();
    await addMember(deck.id, 'ben@example.com', 'editor');
    expect((await call(`/api/decks/${deck.id}`, { cookie: ben.cookie })).status).toBe(200);
    const removed = await call(`/api/decks/${deck.id}/members/${ben.id}`, {
      method: 'DELETE',
      cookie: ana.cookie,
    });
    expect(removed.status).toBe(204);
    await expectNothingFor(ben, deck.id, event.id);
  });

  it('keeps its embed quiet for members too: an embed answers as to any visitor', async () => {
    const { deck, event } = await anasDeck();
    await addMember(deck.id, 'ben@example.com', 'owner');
    const res = await request(`/e/${deck.id}/${event.id}`, { cookie: ben.cookie });
    expect(res.status).toBe(404);
  });
});

describe('roles', () => {
  it('let editors change moments, words and the look, but not sharing, webhooks or deleting', async () => {
    const { deck, event } = await anasDeck();
    await addMember(deck.id, 'ben@example.com', 'editor');
    const d = `/api/decks/${deck.id}`;
    const as = (path: string, init: Parameters<typeof call>[1] = {}) =>
      call(path, { ...init, cookie: ben.cookie });

    expect((await as(d, { method: 'PATCH', json: { name: 'Ida turns 30' } })).status).toBe(200);
    expect(
      (await as(`${d}/events/${event.id}`, { method: 'PATCH', json: { headline: 'Yes' } })).status,
    ).toBe(200);
    expect((await as(`${d}/events`, { method: 'POST', json: party })).status).toBe(201);
    expect((await as(`${d}/views`)).status).toBe(200);
    expect((await as(`${d}/export`)).status).toBe(200);
    expect((await as(`${d}/duplicate`, { method: 'POST' })).status).toBe(201);

    for (const json of [
      { access: 'link' },
      { slug: 'ida' },
      { enabled: false },
      { password: 'secret-pass' },
      { showOnDashboard: false },
    ]) {
      const res = await as(d, { method: 'PATCH', json });
      expect(res.status, JSON.stringify(json)).toBe(403);
      expect(res.body).toMatchObject({ code: 'role' });
    }
    expect((await as(d, { method: 'DELETE' })).status).toBe(403);
    expect((await as(`${d}/webhook`)).status).toBe(403);
    expect(
      (await as(`${d}/webhook`, { method: 'PUT', json: { url: 'https://hooks.example.com/' } }))
        .status,
    ).toBe(403);
    expect(
      (
        await as(`${d}/members`, {
          method: 'POST',
          json: { email: 'cy@example.com', role: 'owner' },
        })
      ).status,
    ).toBe(403);
    expect((await as(`${d}/invites`, { method: 'POST', json: { role: 'owner' } })).status).toBe(
      403,
    );
    expect(
      (await as(`${d}/members/${ana.id}`, { method: 'PUT', json: { role: 'viewer' } })).status,
    ).toBe(403);
    // The deck is still Ana's, private and whole.
    const mine = (await call(d, { cookie: ana.cookie })).body as MemberDeck;
    expect(mine).toMatchObject({ access: 'private', enabled: true });
  });

  it('let viewers look and nothing more', async () => {
    const { deck, event } = await anasDeck();
    await addMember(deck.id, 'cy@example.com', 'viewer');
    const d = `/api/decks/${deck.id}`;
    const got = await call(d, { cookie: cy.cookie });
    expect((got.body as MemberDeck).membership).toEqual({
      role: 'viewer',
      sharedBy: { id: ana.id, name: 'Ana' },
      members: 2,
    });
    for (const route of deckRoutes(deck.id, event.id)) {
      if (route.method === 'GET' && (route.path === d || route.path.endsWith('/members'))) continue;
      const res = await call(route.path, { ...route, cookie: cy.cookie });
      expect(res.status, `${route.method} ${route.path}`).toBe(403);
    }
  });

  it('give owners everything, but never the deck’s maker', async () => {
    const { deck } = await anasDeck();
    await addMember(deck.id, 'ben@example.com', 'owner');
    const d = `/api/decks/${deck.id}`;
    const as = (path: string, init: Parameters<typeof call>[1] = {}) =>
      call(path, { ...init, cookie: ben.cookie });
    expect((await as(d, { method: 'PATCH', json: { access: 'link' } })).status).toBe(200);
    expect((await addMember(deck.id, 'cy@example.com', 'viewer', ben)).status).toBe(201);
    const demote = await as(`${d}/members/${ana.id}`, { method: 'PUT', json: { role: 'viewer' } });
    expect(demote.status).toBe(403);
    expect(demote.body).toMatchObject({ code: 'maker' });
    expect((await as(`${d}/members/${ana.id}`, { method: 'DELETE' })).status).toBe(403);
    // And the maker can't leave by mistake either.
    expect(
      (await call(`${d}/members/${ana.id}`, { method: 'DELETE', cookie: ana.cookie })).status,
    ).toBe(403);
    const members = (await call(`${d}/members`, { cookie: ana.cookie })).body as {
      members: DeckMember[];
    };
    expect(members.members.map((m) => [m.name, m.role, m.maker])).toEqual([
      ['Ana', 'owner', true],
      ['Ben', 'owner', false],
      ['Cy', 'viewer', false],
    ]);
    // Every owner may delete the deck, co-owners included (the owner's decision).
    expect((await as(d, { method: 'DELETE' })).status).toBe(204);
    expect((await call(d, { cookie: ana.cookie })).status).toBe(404);
  });

  it('let anyone but the maker leave in one request', async () => {
    const { deck } = await anasDeck();
    await addMember(deck.id, 'cy@example.com', 'viewer');
    const left = await call(`/api/decks/${deck.id}/members/${cy.id}`, {
      method: 'DELETE',
      cookie: cy.cookie,
    });
    expect(left.status).toBe(204);
    expect((await call(`/api/decks/${deck.id}`, { cookie: cy.cookie })).status).toBe(404);
  });

  it('invite by email without saying who has an account, and never a member twice', async () => {
    const { deck } = await anasDeck();
    const nobody = await addMember(deck.id, 'nobody@example.com', 'editor');
    const known = await call(`/api/decks/${deck.id}/members`, {
      method: 'POST',
      cookie: ana.cookie,
      json: { email: 'cy@example.com', role: 'editor' },
    });
    for (const res of [nobody, known]) {
      expect(res.status).toBe(201);
      expect(Object.keys(res.body ?? {}).sort()).toEqual(['invite', 'link', 'mailed']);
    }
    // Cy isn't on it until she opens the link.
    expect((await call(`/api/decks/${deck.id}`, { cookie: cy.cookie })).status).toBe(404);
    await addMember(deck.id, 'ben@example.com', 'editor');
    expect((await addMember(deck.id, 'ben@example.com', 'viewer')).body).toMatchObject({
      code: 'already-member',
    });
  });
});

describe('saving a moment', () => {
  it('refuses a stale save with the newer moment, never overwriting it', async () => {
    const { deck, event } = await anasDeck();
    await addMember(deck.id, 'ben@example.com', 'editor');
    const path = `/api/decks/${deck.id}/events/${event.id}`;
    expect(event.version).toBe(1);
    const anas = await call(path, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { headline: 'Ana’s words', version: 1 },
    });
    expect((anas.body as DeckEvent).version).toBe(2);
    const bens = await call(path, {
      method: 'PATCH',
      cookie: ben.cookie,
      json: { headline: 'Ben’s words', version: 1 },
    });
    expect(bens.status).toBe(409);
    expect(bens.body).toMatchObject({
      code: 'stale',
      error: 'Someone else changed this moment',
      event: { headline: 'Ana’s words', version: 2 },
    });
    const now = (await call(`/api/decks/${deck.id}`, { cookie: ana.cookie })).body as MemberDeck;
    expect(now.events[0]?.headline).toBe('Ana’s words');
  });
});

describe('photographs on a shared deck', () => {
  it('may be any member’s uploads, or one the deck already shows, never a stranger’s', async () => {
    const { deck, event } = await anasDeck();
    await addMember(deck.id, 'ben@example.com', 'editor');
    const path = `/api/decks/${deck.id}/events/${event.id}`;
    const upload = (owner: string, id: string) => ({
      source: { kind: 'upload', key: `uploads/${owner}/${id}` },
    });
    const anaPhoto = upload(ana.id, '11111111-1111-4111-8111-111111111111');
    const bensPhoto = upload(ben.id, '22222222-2222-4222-8222-222222222222');
    const cysPhoto = upload(cy.id, '33333333-3333-4333-8333-333333333333');
    // Ben uses Ana's photograph and his own on Ana's deck.
    expect(
      (
        await call(path, {
          method: 'PATCH',
          cookie: ben.cookie,
          json: { images: [anaPhoto, bensPhoto] },
        })
      ).status,
    ).toBe(200);
    expect(
      (await call(path, { method: 'PATCH', cookie: ben.cookie, json: { images: [cysPhoto] } }))
        .status,
    ).toBe(400);
    // Ben leaves; his photograph stays on the moment, and Ana can keep it when she edits.
    await call(`/api/decks/${deck.id}/members/${ben.id}`, {
      method: 'DELETE',
      cookie: ben.cookie,
    });
    expect(
      (
        await call(path, {
          method: 'PATCH',
          cookie: ana.cookie,
          json: { images: [bensPhoto, anaPhoto], headline: 'Still here' },
        })
      ).status,
    ).toBe(200);
    // On her own new deck, Ana can't pick up Ben's upload.
    const other = await call('/api/decks', {
      method: 'POST',
      cookie: ana.cookie,
      json: { name: 'Mine', events: [{ ...party, images: [bensPhoto] }] },
    });
    expect(other.status).toBe(400);
  });
});

describe('invitation links', () => {
  async function link(deckId: string, role: 'owner' | 'editor' | 'viewer', who: Who = ana) {
    const res = await call(`/api/decks/${deckId}/invites`, {
      method: 'POST',
      cookie: who.cookie,
      json: { role },
    });
    expect(res.status).toBe(201);
    const url = (res.body as { link: string }).link;
    return url.slice(url.lastIndexOf('/') + 1);
  }

  it('let someone without an account join, while sign-up is closed, once', async () => {
    const { deck } = await anasDeck();
    const t = await link(deck.id, 'editor');
    const info = await call(`/api/invites/${t}`);
    expect(info.body).toMatchObject({
      deck: { name: 'Ida’s 30th', role: 'editor', invitedBy: 'Ana' },
    });
    expect(
      (
        await call('/api/auth/sign-up/email', {
          method: 'POST',
          json: { email: 'dot@example.com', name: 'Dot', password: PASSWORD },
        })
      ).status,
    ).toBe(403);
    const res = await request(`/api/invites/${t}`, {
      method: 'POST',
      json: { name: 'Dot', email: 'dot@example.com', password: PASSWORD },
    });
    expect(res.status).toBe(200);
    const cookie = sessionOf(res) ?? '';
    const list = (await call('/api/decks', { cookie })).body as MemberDeck[];
    expect(list.map((d) => [d.name, d.membership.role])).toEqual([['Ida’s 30th', 'editor']]);
    // The admins' list of invitations doesn't hold a deck's links.
    const people = await call('/api/admin/users', { cookie: admin.cookie });
    expect((people.body as { invites: unknown[] }).invites).toEqual([]);
    // Used once, it's gone.
    expect((await call(`/api/invites/${t}`)).status).toBe(404);
  });

  it('let someone signed in join, and are the deck owners’ to withdraw', async () => {
    const { deck } = await anasDeck();
    const t = await link(deck.id, 'viewer');
    const joined = await call(`/api/join/${t}`, { method: 'POST', cookie: ben.cookie });
    expect(joined.status).toBe(200);
    expect((joined.body as MemberDeck).membership.role).toBe('viewer');
    expect((await call(`/api/join/${t}`, { method: 'POST', cookie: cy.cookie })).status).toBe(404);

    const t2 = await link(deck.id, 'viewer');
    void t2;
    const open = (await call(`/api/decks/${deck.id}/members`, { cookie: ana.cookie })).body as {
      invites: { id: string }[];
    };
    const id = open.invites[0]?.id ?? '';
    // A viewer sees the members but not the links, and can't withdraw them.
    const seen = (await call(`/api/decks/${deck.id}/members`, { cookie: ben.cookie })).body as {
      invites: unknown[];
    };
    expect(seen.invites).toEqual([]);
    expect(
      (await call(`/api/decks/${deck.id}/invites/${id}`, { method: 'DELETE', cookie: ben.cookie }))
        .status,
    ).toBe(403);
    expect(
      (await call(`/api/decks/${deck.id}/invites/${id}`, { method: 'DELETE', cookie: ana.cookie }))
        .status,
    ).toBe(204);
  });
});

describe('tokens on shared decks', () => {
  it('act as their person’s memberships, within their scope', async () => {
    const { deck, event } = await anasDeck();
    await addMember(deck.id, 'ben@example.com', 'editor');
    const read = await token(ben, 'read');
    const write = await token(ben, 'write');
    const d = `/api/decks/${deck.id}`;
    expect((await call(d, { token: read })).status).toBe(200);
    expect((await call(`/api/v1/next?deck=${deck.id}`, { token: read })).status).toBe(200);
    expect(
      (
        await call(`${d}/events/${event.id}`, {
          method: 'PATCH',
          token: read,
          json: { headline: 'x' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(`${d}/events/${event.id}`, {
          method: 'PATCH',
          token: write,
          json: { headline: 'x' },
        })
      ).status,
    ).toBe(200);
    // Sharing stays with a signed-in person.
    expect((await call(`${d}/members`, { token: read })).status).toBe(403);
    expect((await call(`/api/join/x`, { method: 'POST', token: write })).status).toBe(403);
    // Taken off the deck, the token reaches nothing of it.
    await call(`${d}/members/${ben.id}`, { method: 'DELETE', cookie: ana.cookie });
    expect((await call(d, { token: read })).status).toBe(404);
    expect((await call(`/api/v1/next?deck=${deck.id}`, { token: read })).status).toBe(404);
  });
});

describe('deleting an account', () => {
  it('hands a shared deck to its next owner instead of deleting it', async () => {
    const { deck, event } = await anasDeck();
    await addMember(deck.id, 'ben@example.com', 'owner');
    const alone = (
      await call('/api/decks', { method: 'POST', cookie: ana.cookie, json: { name: 'Solo' } })
    ).body as MemberDeck;
    // Three of Ana's uploads: the shared deck shows one, which stays when her account goes. The
    // others go: one nothing shows, and one in the deck that is hers alone.
    const shown = `uploads/${ana.id}/11111111-1111-4111-8111-111111111111`;
    const unused = `uploads/${ana.id}/22222222-2222-4222-8222-222222222222`;
    const solo = `uploads/${ana.id}/33333333-3333-4333-8333-333333333333`;
    const webp = new Uint8Array([1, 2, 3]);
    await store.put(`${shown}/640.webp`, webp, 'image/webp');
    await store.put(`${unused}/640.webp`, webp, 'image/webp');
    await store.put(`${solo}/640.webp`, webp, 'image/webp');
    const evening = await call(`/api/decks/${alone.id}/events`, {
      method: 'POST',
      cookie: ana.cookie,
      json: {
        headline: 'A quiet evening',
        localDateTime: '2031-09-01T19:00',
        timeZone: 'Europe/Copenhagen',
        images: [{ source: { kind: 'upload', key: solo } }],
      },
    });
    expect(evening.status).toBe(201);
    await call(`/api/decks/${deck.id}/events/${event.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { images: [{ source: { kind: 'upload', key: shown } }] },
    });
    const removal = await call(`/api/admin/users/${ana.id}/removal`, { cookie: admin.cookie });
    expect(removal.body).toMatchObject({ decks: 1, uploads: 2 });
    expect(
      (await call(`/api/admin/users/${ana.id}`, { method: 'DELETE', cookie: admin.cookie })).status,
    ).toBe(204);
    const bens = (await call('/api/decks', { cookie: ben.cookie })).body as MemberDeck[];
    expect(bens.map((d) => [d.id, d.membership.sharedBy])).toEqual([[deck.id, null]]);
    expect((await call(`/api/decks/${alone.id}`, { cookie: ben.cookie })).status).toBe(404);
    expect(await store.list(`uploads/${ana.id}`)).toEqual([`${shown}/640.webp`]);
  });
});

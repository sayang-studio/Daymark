// M26: after the day. Memories, what a deck does with moments whose day is over, archiving and
// a year in review, through the API and on the deck's public page.
import type { Deck, DeckEvent, MemberDeck } from '@daymark/core';
import { unzip } from '@daymark/core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { folderStore, type ObjectStore } from '@daymark/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
// 40 days after 1 December 2026 in Copenhagen.
const T0 = Date.parse('2027-01-10T12:00:00Z');

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let admin: Who;
let ana: Who;
let ben: Who;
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
  const res = await request('/api/auth/sign-up/email', {
    method: 'POST',
    json: { email, name, password: PASSWORD },
  });
  const cookie = sessionOf(res);
  if (!cookie) throw new Error(`Sign-up failed: ${String(res.status)}`);
  const me = (await (await request('/api/me', { cookie })).json()) as User;
  return { ...me, cookie };
}

beforeEach(async () => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  dir = mkdtempSync(join(tmpdir(), 'daymark-after-'));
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
  await call('/api/settings', {
    method: 'PATCH',
    cookie: admin.cookie,
    json: { registration: 'open' },
  });
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
  // From here on, only invitations let anyone in.
  await call('/api/settings', {
    method: 'PATCH',
    cookie: admin.cookie,
    json: { registration: 'closed' },
  });
});
afterEach(() => {
  close();
  rmSync(dir, { recursive: true, force: true });
});

const past = {
  localDateTime: '2026-12-01T09:00',
  timeZone: 'Europe/Copenhagen',
  headline: 'Lift off for Lisbon',
  arrivalText: 'We are off',
  images: [{ source: { kind: 'url', url: 'https://images.example.com/plane.jpg' } }],
};
const soon = {
  localDateTime: '2027-02-21T19:00',
  timeZone: 'Europe/Copenhagen',
  headline: 'The party',
};
const credit = { provider: 'unsplash', name: 'Ana Lund', url: 'https://unsplash.com/@ana' };
const album = {
  note: 'That rooftop',
  images: [
    { source: { kind: 'url', url: 'https://images.example.com/day-1.jpg' }, credit },
    { source: { kind: 'url', url: 'https://images.example.com/day-2.jpg' } },
  ],
};

/** Ana's deck, shared by link, with the given moments. */
async function deckWith(...events: object[]) {
  const made = await call('/api/decks', {
    method: 'POST',
    cookie: ana.cookie,
    json: { name: 'Lisbon in spring', events },
  });
  const deck = made.body as MemberDeck;
  await call(`/api/decks/${deck.id}`, {
    method: 'PATCH',
    cookie: ana.cookie,
    json: { access: 'link' },
  });
  return deck;
}
const page = async (path: string, cookie?: string) => {
  const res = await request(path, cookie ? { cookie } : {});
  return { status: res.status, html: await res.text() };
};

describe('memories', () => {
  it('turn a past moment into “40 days ago” with its note and album on the deck', async () => {
    const deck = await deckWith(past, soon);
    const event = deck.events[0] as DeckEvent;
    const saved = await call(`/api/decks/${deck.id}/events/${event.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { memory: album },
    });
    expect(saved.status).toBe(200);
    expect((saved.body as DeckEvent).memory).toMatchObject({ note: 'That rooftop' });

    const { status, html } = await page(`/d/${deck.id}`);
    expect(status).toBe(200);
    expect(html).toContain('<p class="dm-ago">40 days ago</p>');
    expect(html).toContain('That rooftop');
    expect(html).toContain('images.example.com/day-1.jpg');
    // The album leads; the moment's own photograph waits until it is a moment again.
    expect(html).not.toContain('images.example.com/plane.jpg');
    // Upcoming first: the party opens the deck, the memory follows.
    expect(html.indexOf('The party')).toBeLessThan(html.indexOf('Lift off for Lisbon'));
  });

  it('can’t take a photograph from someone else’s uploads', async () => {
    const deck = await deckWith(past);
    const event = deck.events[0] as DeckEvent;
    const res = await call(`/api/decks/${deck.id}/events/${event.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: {
        memory: { images: [{ source: { kind: 'upload', key: `uploads/${ben.id}/x.jpg` } }] },
      },
    });
    expect(res.status).toBe(400);
  });

  it('hide past moments from visitors when the deck asks, never from the owner’s editor', async () => {
    const deck = await deckWith(past, soon);
    await call(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { afterDay: 'hide' },
    });
    expect((await page(`/d/${deck.id}`)).html).not.toContain('Lift off for Lisbon');
    const mine = await call(`/api/decks/${deck.id}`, { cookie: ana.cookie });
    expect((mine.body as Deck).events).toHaveLength(2);
  });

  it('travel in an export and come back with an import, credits too', async () => {
    const deck = await deckWith(past);
    const event = deck.events[0] as DeckEvent;
    await call(`/api/decks/${deck.id}/events/${event.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { memory: album },
    });
    await call(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { afterDay: 'memories' },
    });
    const res = await app.request(`/api/decks/${deck.id}/export`, {
      headers: { cookie: ana.cookie },
    });
    const archive = new Uint8Array(await res.arrayBuffer());
    const doc = JSON.parse(new TextDecoder().decode((await unzip(archive)).get('deck.json'))) as {
      version: number;
    };
    expect(doc.version).toBeGreaterThanOrEqual(6);
    const imported = await app.request('/api/decks/import', {
      method: 'POST',
      headers: { origin: BASE.origin, cookie: ben.cookie, 'content-type': 'application/zip' },
      body: archive,
    });
    expect(imported.status).toBe(201);
    const copy = (await imported.json()) as Deck;
    expect(copy.afterDay).toBe('memories');
    expect(copy.events[0]?.memory?.note).toBe('That rooftop');
    expect(copy.events[0]?.memory?.images[0]?.credit).toEqual(credit);
  });
});

describe('archive', () => {
  it('waits until every moment has arrived, and is for owners', async () => {
    const deck = await deckWith(past, soon);
    const early = await call(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { archive: { link: true } },
    });
    expect(early.status).toBe(400);

    const done = await deckWith(past);
    await call(`/api/decks/${done.id}/members`, {
      method: 'POST',
      cookie: ana.cookie,
      json: { email: 'ben@example.com', role: 'editor' },
    });
    const byEditor = await call(`/api/decks/${done.id}`, {
      method: 'PATCH',
      cookie: ben.cookie,
      json: { archive: { link: true } },
    });
    expect(byEditor.status).toBe(403);
  });

  it('closes the link for visitors when asked, never for members', async () => {
    const deck = await deckWith(past);
    const archived = await call(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { archive: { link: false } },
    });
    expect(archived.status).toBe(200);
    expect((archived.body as Deck).archived).toMatchObject({ link: false });
    expect((await page(`/d/${deck.id}`)).status).toBe(404);
    const own = await page(`/d/${deck.id}`, ana.cookie);
    expect(own.status).toBe(200);
    expect(own.html).toContain('it is archived, its link closed');

    await call(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { archive: { link: true } },
    });
    expect((await page(`/d/${deck.id}`)).status).toBe(200);
    const back = await call(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { archive: null },
    });
    expect((back.body as Deck).archived).toBeUndefined();
  });
});

describe('a year in review', () => {
  it('makes a private deck from the year’s memories, or says there are none', async () => {
    const deck = await deckWith(past, soon);
    const event = deck.events[0] as DeckEvent;
    await call(`/api/decks/${deck.id}/events/${event.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { memory: album },
    });
    const review = await call('/api/decks/year-review', {
      method: 'POST',
      cookie: ana.cookie,
      json: { year: 2026 },
    });
    expect(review.status).toBe(201);
    expect(review.body).toMatchObject({ name: '2026 in memories', access: 'private' });
    expect((review.body as Deck).events.map((e) => e.headline)).toEqual(['Lift off for Lisbon']);

    const none = await call('/api/decks/year-review', {
      method: 'POST',
      cookie: ben.cookie,
      json: { year: 2026 },
    });
    expect(none.status).toBe(404);
  });
});

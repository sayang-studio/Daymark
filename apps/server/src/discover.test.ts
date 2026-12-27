// M30: decks search engines may find. Owners may let search engines find a deck shared by link
// while the instance allows it; then it is in the sitemap and its page may be indexed. Nothing
// else ever is, a covered moment (M25) never shows, and the owner never loses access.
import type { Deck } from '@daymark/core';
import { addLibraryImage, createCollection, updateDeck, type Db, type User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import type { CardRenderer } from '@daymark/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import { addToDeck, joining } from './test-accounts';

const BASE = new URL('http://localhost:3000');
const SECRET_KEY = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
/** 5 December 2026, noon in Copenhagen. */
const NOW = Date.parse('2026-12-05T11:00:00Z');
/** Anything of the covered moment's own. */
const SECRET = /SECRET|2026-12-20/;

type Who = User & { cookie: string };

let db: Db;
let auth: Auth;
let close: () => void;
let app: ReturnType<typeof createApp>;
let clock = NOW;
let ana: Who;
let ben: Who;
let cy: Who;
let deck: Deck;
const renderCard: CardRenderer = (spec) =>
  Promise.resolve(new TextEncoder().encode(JSON.stringify(spec)));

async function request(
  path: string,
  init: { method?: string; json?: unknown; cookie?: string } = {},
) {
  const headers: Record<string, string> = { origin: BASE.origin };
  if (init.cookie) headers.cookie = init.cookie;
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
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : null };
}
async function text(path: string, who: Who | null = null) {
  const res = await request(path, who ? { cookie: who.cookie } : {});
  return { status: res.status, body: await res.text(), headers: res.headers };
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
const patchDeck = (who: Who, id: string, json: unknown) =>
  call(`/api/decks/${id}`, { method: 'PATCH', cookie: who.cookie, json });
const allow = (on: boolean) =>
  call('/api/settings', { method: 'PATCH', cookie: ana.cookie, json: { discoverableDecks: on } });

/** A covered moment that comes first: its words and time are the secret. */
const surprise = {
  localDateTime: '2026-12-20T09:40',
  timeZone: 'Europe/Copenhagen',
  reveal: { localDateTime: '2026-12-18T07:00', timeZone: 'Europe/Copenhagen' },
  eyebrow: 'SECRET-EYEBROW',
  headline: 'SECRET-HEADLINE',
  images: [
    { source: { kind: 'url', url: 'https://images.example.com/SECRET.jpg' }, alt: 'SECRET' },
  ],
};
const lanterns = {
  localDateTime: '2027-01-10T19:00',
  timeZone: 'Europe/Copenhagen',
  eyebrow: 'The old harbour',
  headline: 'Lanterns on the water',
  images: [{ source: { kind: 'url', url: 'https://images.example.com/lanterns.jpg' } }],
};

async function makeDeck(who: Who, name: string, events: unknown[], slug?: string) {
  const made = await call('/api/decks', {
    method: 'POST',
    cookie: who.cookie,
    json: { name, events },
  });
  expect(made.status).toBe(201);
  const id = (made.body as Deck).id;
  const shared = await patchDeck(who, id, { access: 'link', ...(slug ? { slug } : {}) });
  expect(shared.status).toBe(200);
  return shared.body as Deck;
}

beforeEach(async () => {
  clock = NOW;
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({
    db,
    baseUrl: BASE,
    secret: SECRET_KEY,
    mode: 'multi-user',
    rateLimit: false,
  });
  app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', now: () => clock, renderCard });
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
  cy = await signUp('cy@example.com', 'Cy');
  deck = await makeDeck(ana, 'Harbour Lights Festival', [surprise, lanterns], 'harbour');
  addToDeck(db, deck.id, cy.email, 'editor');
});
afterEach(() => close());

describe('while the instance doesn’t allow it (the default)', () => {
  it('refuses the switch and keeps every deck out of search engines', async () => {
    const refused = await patchDeck(ana, deck.id, { discoverable: true });
    expect(refused.status).toBe(400);
    // In the words of the setting that would allow it (M30).
    expect(JSON.stringify(refused.body)).toContain('“Decks in search results”');
    expect((await text('/robots.txt')).body).toBe('User-agent: *\nAllow: /privacy$\nDisallow: /\n');
    expect((await text('/sitemap.xml')).status).toBe(404);
    const page = await text('/d/harbour');
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(page.body).toContain('<meta name="robots" content="noindex, nofollow">');
  });
});

describe('with discoverable decks allowed', () => {
  beforeEach(async () => {
    expect((await allow(true)).status).toBe(200);
  });

  it('lets only an owner switch it on, and only for a deck shared by link', async () => {
    expect((await patchDeck(cy, deck.id, { discoverable: true })).status).toBe(403);
    expect((await patchDeck(ben, deck.id, { discoverable: true })).status).toBe(404);
    const locked = await makeDeck(ana, 'Family', [lanterns]);
    await patchDeck(ana, locked.id, { access: 'password', password: 'a secret one' });
    expect((await patchDeck(ana, locked.id, { discoverable: true })).status).toBe(400);
    await patchDeck(ana, locked.id, { access: 'private' });
    expect((await patchDeck(ana, locked.id, { discoverable: true })).status).toBe(400);
    const on = await patchDeck(ana, deck.id, { discoverable: true });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ discoverable: true });
  });

  describe('a discoverable deck', () => {
    beforeEach(async () => {
      expect((await patchDeck(ana, deck.id, { discoverable: true })).status).toBe(200);
    });

    it('without cards, gives only pictures that crawlers may fetch', async () => {
      app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', now: () => clock });
      const image = async () =>
        /<image:loc>([^<]*)/.exec((await text('/sitemap.xml')).body)?.[1] ?? null;
      expect(await image()).toBe('https://images.example.com/lanterns.jpg');
      const harbour = createCollection(db, { name: 'Harbour', description: '' });
      if (harbour === 'taken') throw new Error('taken');
      const key = 'library/harbour.jpg';
      addLibraryImage(db, { key, collectionId: harbour.id, alt: '', width: 1600, height: 1000 });
      const event = deck.events.find((e) => e.headline === lanterns.headline)?.id ?? '';
      const saved = await call(`/api/decks/${deck.id}/events/${event}`, {
        method: 'PATCH',
        cookie: ana.cookie,
        json: { images: [{ source: { kind: 'library', key } }] },
      });
      expect(saved.status).toBe(200);
      // `/media/` is what robots.txt keeps them out of.
      expect(await image()).toBeNull();
    });

    it('is in the sitemap with its card, and robots.txt opens for it alone', async () => {
      const robots = (await text('/robots.txt')).body;
      expect(robots).toBe(
        [
          'User-agent: *',
          'Allow: /privacy$',
          'Allow: /d/harbour$',
          'Allow: /d/harbour/card.jpg',
          'Allow: /d/harbour/*/card.jpg',
          'Disallow: /',
          '',
          'Sitemap: http://localhost:3000/sitemap.xml',
          '',
        ].join('\n'),
      );
      const sitemap = await text('/sitemap.xml');
      expect(sitemap.status).toBe(200);
      expect(sitemap.body).toContain('<loc>http://localhost:3000/d/harbour</loc>');
      expect(sitemap.body).toMatch(
        /<image:loc>http:\/\/localhost:3000\/d\/harbour\/[^<]+\/card\.jpg/,
      );
      // Landing indexing is a setting of its own.
      expect(sitemap.body).not.toContain('/countdown/birthday');
      expect(sitemap.body).not.toMatch(SECRET);
    });

    it('drops noindex and carries an Event for each uncovered moment to come', async () => {
      const page = await text('/d/harbour');
      expect(page.headers.get('x-robots-tag')).toBeNull();
      expect(page.body).toContain('<meta name="robots" content="index, follow');
      expect(page.body).toContain('<link rel="canonical" href="http://localhost:3000/d/harbour">');
      const ld = /<script type="application\/ld\+json">(.+?)<\/script>/.exec(page.body)?.[1];
      const events = JSON.parse(ld ?? '[]') as { name: string; startDate: string }[];
      expect(events.map((e) => [e.name, e.startDate])).toEqual([
        ['Lanterns on the water', '2027-01-10T19:00:00+01:00'],
      ]);
      expect(ld).not.toMatch(SECRET);
      // Opened by its id, it still names its short link as the address to index.
      const byId = await text(`/d/${deck.id}`);
      expect(byId.body).toContain('<link rel="canonical" href="http://localhost:3000/d/harbour">');
      const card = await request('/d/harbour/card.jpg');
      expect(card.headers.get('x-robots-tag')).toBeNull();
    });

    it('shows a covered moment only once it is revealed', async () => {
      clock = Date.parse('2026-12-18T06:00:00Z');
      const page = await text('/d/harbour');
      const ld = /<script type="application\/ld\+json">(.+?)<\/script>/.exec(page.body)?.[1];
      expect(ld).toContain('SECRET-HEADLINE');
    });

    it('is hidden at once when the instance switches discovery off, and the owner keeps it', async () => {
      await allow(false);
      expect((await text('/robots.txt')).body).toBe(
        'User-agent: *\nAllow: /privacy$\nDisallow: /\n',
      );
      expect((await text('/d/harbour')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect((await text('/sitemap.xml')).status).toBe(404);
      const own = await call(`/api/decks/${deck.id}`, { cookie: ana.cookie });
      expect(own.body).toMatchObject({ discoverable: true });
    });

    it('drops out when disabled or shared another way, and stays off', async () => {
      const listed = async () => (await text('/sitemap.xml')).body.includes('/d/harbour');
      await patchDeck(ana, deck.id, { enabled: false });
      expect(await listed()).toBe(false);
      expect((await text('/d/harbour', ana)).status).toBe(200);
      await patchDeck(ana, deck.id, { enabled: true });
      expect(await listed()).toBe(true);
      await patchDeck(ana, deck.id, { access: 'private' });
      expect(await listed()).toBe(false);
      await patchDeck(ana, deck.id, { access: 'link' });
      // Sharing it another way switched it off; it isn't found again unasked.
      expect(await listed()).toBe(false);
      expect((await text('/d/harbour')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
      const own = await call(`/api/decks/${deck.id}`, { cookie: ana.cookie });
      expect(own.body).toMatchObject({ discoverable: false });
    });

    it('is loaded for crawlers once in five minutes, and again after any change', async () => {
      const read = async () => [
        (await text('/robots.txt')).body,
        (await text('/sitemap.xml')).body,
      ];
      const before = await read();
      // Written past the app, so only the time tells.
      updateDeck(db, ana.id, deck.id, { slug: 'pier' });
      clock = NOW + 4 * 60_000;
      expect(await read()).toEqual(before);
      clock = NOW + 5 * 60_000;
      for (const body of await read()) expect(body).toContain('/d/pier');
      await patchDeck(ana, deck.id, { slug: 'quay' });
      for (const body of await read()) expect(body).toContain('/d/quay');
    });

    it('leaves other decks out of robots.txt and the sitemap', async () => {
      const other = await makeDeck(ben, 'Long Table Supper', [lanterns], 'supper');
      expect((await text('/robots.txt')).body).not.toContain('supper');
      expect((await text('/sitemap.xml')).body).not.toContain('supper');
      expect((await text('/d/supper')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
      await patchDeck(ben, other.id, { discoverable: true });
      expect((await text('/robots.txt')).body).toContain('Allow: /d/supper$');
    });
  });
});

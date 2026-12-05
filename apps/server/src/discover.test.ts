// M30: discoverable decks. Owners may make a deck shared by link discoverable while the instance
// allows it; then it is in the gallery at /explore and the sitemap, and search engines may index
// it. Nothing else ever is, a covered moment (M25) never shows, and the owner never loses access.
import type { Deck, GalleryDeckSummary } from '@daymark/core';
import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import type { CardRenderer } from '@daymark/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth } from './auth';

const BASE = new URL('http://localhost:3000');
const SECRET_KEY = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
/** 5 December 2026, noon in Copenhagen. */
const NOW = Date.parse('2026-12-05T11:00:00Z');
/** Anything of the covered moment's own. */
const SECRET = /SECRET|2026-12-20/;

type Who = User & { cookie: string };

let db: Db;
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
  const res = await request('/api/auth/sign-up/email', {
    method: 'POST',
    json: { email, name, password: PASSWORD },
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
  const auth = createAuth({
    db,
    baseUrl: BASE,
    secret: SECRET_KEY,
    mode: 'multi-user',
    rateLimit: false,
  });
  app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', now: () => clock, renderCard });
  ana = await signUp('ana@example.com', 'Ana');
  await call('/api/settings', {
    method: 'PATCH',
    cookie: ana.cookie,
    json: { registration: 'open' },
  });
  ben = await signUp('ben@example.com', 'Ben');
  cy = await signUp('cy@example.com', 'Cy');
  deck = await makeDeck(ana, 'Harbour Lights Festival', [surprise, lanterns], 'harbour');
  await call(`/api/decks/${deck.id}/members`, {
    method: 'POST',
    cookie: ana.cookie,
    json: { email: cy.email, role: 'editor' },
  });
});
afterEach(() => close());

describe('while the instance doesn’t allow it (the default)', () => {
  it('has no gallery, refuses the switch and keeps every deck out of search engines', async () => {
    expect((await text('/explore')).status).toBe(404);
    const refused = await patchDeck(ana, deck.id, { discoverable: true });
    expect(refused.status).toBe(400);
    expect((await text('/robots.txt')).body).toBe('User-agent: *\nDisallow: /\n');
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
    expect(on.body).toMatchObject({ discoverable: true, galleryHidden: false });
  });

  describe('a discoverable deck', () => {
    beforeEach(async () => {
      expect((await patchDeck(ana, deck.id, { discoverable: true })).status).toBe(200);
    });

    it('is in the gallery with its next uncovered moment and no owner’s name', async () => {
      const page = await text('/explore');
      expect(page.status).toBe(200);
      expect(page.headers.get('x-robots-tag')).toBeNull();
      expect(page.body).toContain('index, follow');
      expect(page.body).toContain('href="/d/harbour"');
      expect(page.body).toContain('Harbour Lights Festival');
      expect(page.body).toContain('Next: Lanterns on the water');
      expect(page.body).toContain('https://images.example.com/lanterns.jpg');
      expect(page.body).not.toMatch(SECRET);
      expect(page.body).not.toMatch(/Ana|ana@example\.com/);
    });

    it('is in the sitemap with its card, and robots.txt points there', async () => {
      const robots = await text('/robots.txt');
      expect(robots.body).toContain('Allow: /\n');
      expect(robots.body).toContain('Sitemap: http://localhost:3000/sitemap.xml');
      const sitemap = await text('/sitemap.xml');
      expect(sitemap.status).toBe(200);
      expect(sitemap.body).toContain('<loc>http://localhost:3000/explore</loc>');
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
      const page = await text('/explore');
      expect(page.body).toContain('Next: SECRET-HEADLINE');
    });

    it('is hidden at once when the instance switches discovery off, and the owner keeps it', async () => {
      await allow(false);
      expect((await text('/explore')).status).toBe(404);
      expect((await text('/d/harbour')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect((await text('/sitemap.xml')).status).toBe(404);
      const own = await call(`/api/decks/${deck.id}`, { cookie: ana.cookie });
      expect(own.body).toMatchObject({ discoverable: true });
    });

    it('leaves the gallery when shared another way or disabled', async () => {
      await patchDeck(ana, deck.id, { enabled: false });
      expect((await text('/explore')).body).not.toContain('Harbour');
      expect((await text('/sitemap.xml')).body).not.toContain('/d/harbour');
      await patchDeck(ana, deck.id, { enabled: true });
      expect((await text('/explore')).body).toContain('Harbour');
      await patchDeck(ana, deck.id, { access: 'private' });
      expect((await text('/explore')).body).not.toContain('Harbour');
      await patchDeck(ana, deck.id, { access: 'link' });
      // Sharing it another way switched it off; it isn't listed again unasked.
      expect((await text('/explore')).body).not.toContain('Harbour');
    });

    it('lets an admin hide it, while the owner still reaches it and sees why', async () => {
      const list = await call('/api/admin/gallery', { cookie: ana.cookie });
      expect(list.body).toEqual([
        {
          id: deck.id,
          name: 'Harbour Lights Festival',
          path: '/d/harbour',
          hidden: false,
          next: 'Lanterns on the water, in 36 days',
        },
      ] satisfies GalleryDeckSummary[]);
      expect(JSON.stringify(list.body)).not.toMatch(SECRET);
      // Not for anyone but admins.
      expect((await call('/api/admin/gallery', { cookie: ben.cookie })).status).toBe(404);
      const hide = (json: unknown, who = ana) =>
        call(`/api/admin/gallery/${deck.id}`, { method: 'PATCH', cookie: who.cookie, json });
      expect((await hide({ hidden: true }, ben)).status).toBe(404);
      expect((await hide({ hidden: true })).status).toBe(204);
      expect((await text('/explore')).body).toContain('Nothing to explore yet.');
      expect((await text('/d/harbour')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect((await text('/d/harbour')).status).toBe(200);
      const own = await call(`/api/decks/${deck.id}`, { cookie: ana.cookie });
      expect(own.body).toMatchObject({ discoverable: true, galleryHidden: true });
      expect((await call('/api/admin/gallery', { cookie: ana.cookie })).body).toMatchObject([
        { hidden: true },
      ]);
      expect((await hide({ hidden: false })).status).toBe(204);
      expect((await text('/explore')).body).toContain('Harbour');
      expect(
        (
          await call('/api/admin/gallery/missing', {
            method: 'PATCH',
            cookie: ana.cookie,
            json: { hidden: true },
          })
        ).status,
      ).toBe(404);
    });

    it('sorts the gallery by what comes next', async () => {
      const soon = await makeDeck(ben, 'Long Table Supper', [
        { ...lanterns, localDateTime: '2026-12-10T18:00', headline: 'Doors open' },
      ]);
      await patchDeck(ben, soon.id, { discoverable: true });
      const page = (await text('/explore')).body;
      expect(page.indexOf('Long Table Supper')).toBeLessThan(page.indexOf('Harbour Lights'));
    });

    it('links the gallery from the landing page', async () => {
      expect((await text('/')).body).toContain('href="/explore"');
      await allow(false);
      expect((await text('/')).body).not.toContain('href="/explore"');
    });
  });
});

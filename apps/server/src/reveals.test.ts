// M25: reveals. A covered moment's words, photographs and route never leave the server before its
// reveal, by any road a visitor (or a viewer-role member) can take: the page, the moment link,
// its preview card, the embed, the calendar feed and file, the manifest, the v1 API and its text,
// and webhooks. Owners and editors still see everything in the management app.
import type { Deck } from '@daymark/core';
import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import type { CardRenderer, CardSpec } from '@daymark/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import { addToDeck, joining } from './test-accounts';
import { secretBox } from './secrets';
import { sendDueWebhooks, type Fetcher } from './webhooks';

const BASE = new URL('http://localhost:3000');
const SECRET_KEY = 'a test secret that is long enough to sign sessions';
const box = secretBox(SECRET_KEY);
const PASSWORD = 'correct horse battery';
/** 5 December 2026, noon in Copenhagen. */
const NOW = Date.parse('2026-12-05T11:00:00Z');
/** The reveal: 18 December, 07:00 in Copenhagen. */
const REVEAL = Date.parse('2026-12-18T06:00:00Z');
/** Anything of the moment's own: none of it may be sent before the reveal. */
const SECRET = /SECRET|2027-02-14|images\.example\.com/;

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let clock = NOW;
let ana: Who;
let ben: Who;
let cy: Who;
const painted: CardSpec[] = [];
const renderCard: CardRenderer = (spec, photo) => {
  painted.push(spec);
  return Promise.resolve(new TextEncoder().encode(JSON.stringify({ spec, photo: !!photo })));
};
let hooks: Request[] = [];
const fetcher: Fetcher = (request) => {
  hooks.push(request.clone());
  return Promise.resolve(new Response('ok'));
};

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

/** What a visitor (or `who`) gets at `path`, as text. */
async function text(path: string, who: Who | null = null) {
  const res = await request(path, who ? { cookie: who.cookie } : {});
  return { status: res.status, body: await res.text(), headers: res.headers };
}

const secretTrip = {
  localDateTime: '2027-02-14T09:40',
  timeZone: 'Europe/Copenhagen',
  reveal: { localDateTime: '2026-12-18T07:00', timeZone: 'Europe/Copenhagen' },
  eyebrow: 'SECRET-EYEBROW',
  headline: 'SECRET-HEADLINE',
  arrivalText: 'SECRET-ARRIVAL',
  route: { from: 'Home', to: 'SECRET-PLACE' },
  images: [
    { source: { kind: 'url', url: 'https://images.example.com/SECRET.jpg' }, alt: 'SECRET' },
  ],
};
const newYear = {
  localDateTime: '2027-01-01T00:00',
  timeZone: 'Europe/Copenhagen',
  headline: 'New year',
};

let deck: Deck;
let tripId: string;

beforeEach(async () => {
  clock = NOW;
  hooks = [];
  painted.length = 0;
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({
    db,
    baseUrl: BASE,
    secret: SECRET_KEY,
    mode: 'multi-user',
    rateLimit: false,
  });
  app = createApp({
    db,
    auth,
    baseUrl: BASE,
    mode: 'multi-user',
    secret: SECRET_KEY,
    now: () => clock,
    renderCard,
    fetcher,
  });
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
  cy = await signUp('cy@example.com', 'Cy');
  const made = await call('/api/decks', {
    method: 'POST',
    cookie: ana.cookie,
    json: { name: 'A surprise for Ben', events: [secretTrip, newYear] },
  });
  expect(made.status).toBe(201);
  deck = (
    await call(`/api/decks/${(made.body as Deck).id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { access: 'link', slug: 'surprise' },
    })
  ).body as Deck;
  tripId = deck.events.find((e) => e.reveal)?.id ?? '';
  for (const [who, role] of [
    [ben, 'viewer'],
    [cy, 'editor'],
  ] as const) {
    addToDeck(db, deck.id, who.email, role);
  }
});
afterEach(() => close());

describe('before the reveal', () => {
  it('sends the deck page, the moment and the moment alone with the cover only', async () => {
    for (const path of ['/d/surprise', `/d/surprise/${tripId}`, `/d/surprise/${tripId}?alone`]) {
      const page = await text(path);
      expect(page.status, path).toBe(200);
      expect(page.body, path).not.toMatch(SECRET);
      expect(page.body, path).toContain('Revealed on 18 December');
      expect(page.body, path).toContain('data-covered');
      // A link deck is kept offline (M19): the kept copy is this covered page.
      expect(page.headers.get('x-daymark-offline'), path).toBe('keep');
    }
  });

  it('paints its preview card from the cover', async () => {
    const page = await text(`/d/surprise/${tripId}`);
    const og = /property="og:image" content="([^"]+)"/.exec(page.body)?.[1] ?? '';
    expect(og).toContain(`/d/surprise/${tripId}/card.jpg`);
    const card = await text(`/d/surprise/${tripId}/card.jpg`);
    expect(card.status).toBe(200);
    expect(card.body).not.toMatch(SECRET);
    expect(painted.at(-1)).toMatchObject({ kind: 'moment', title: 'A surprise', focus: null });
    expect(card.body).toContain('"photo":false');
    // The deck's own card opens on the covered moment too.
    const deckCard = await text('/d/surprise/card.jpg');
    expect(deckCard.body).not.toMatch(SECRET);
  });

  it('embeds it as a cover', async () => {
    const embed = await text(`/e/surprise/${tripId}`);
    expect(embed.status).toBe(200);
    expect(embed.body).not.toMatch(SECRET);
    expect(embed.body).toContain('dm-embed-cover');
  });

  it('lets no cache keep the embed or a card past the reveal', async () => {
    const maxAge = async (path: string) =>
      Number(/max-age=(\d+)/.exec((await text(path)).headers.get('cache-control') ?? '')?.[1]);
    const paths = [`/e/surprise/${tripId}`, `/d/surprise/${tripId}/card.jpg`];
    expect(await Promise.all(paths.map(maxAge))).toEqual([300, 3600]);
    clock = REVEAL - 90_500;
    expect(await Promise.all(paths.map(maxAge))).toEqual([91, 91]);
  });

  it('leaves it out of the calendar feed, and has no calendar file for it', async () => {
    const feed = await text('/d/surprise/calendar.ics');
    expect(feed.status).toBe(200);
    expect(feed.body).toContain('New year');
    expect(feed.body).not.toMatch(SECRET);
    expect(feed.body).not.toContain('SUMMARY:A surprise');
    expect((await text(`/d/surprise/calendar/${tripId}.ics`)).status).toBe(404);
  });

  it('keeps the manifest and the gate free of it', async () => {
    const manifest = await text('/d/surprise/manifest.webmanifest');
    expect(manifest.status).toBe(200);
    expect(manifest.body).not.toMatch(SECRET);
  });

  it('answers the v1 API and its text with the reveal under a placeholder', async () => {
    const next = await call('/api/v1/next?deck=surprise');
    expect(next.status).toBe(200);
    expect(JSON.stringify(next.body)).not.toMatch(SECRET);
    expect(next.body).toMatchObject({
      next: {
        id: tripId,
        headline: 'A surprise',
        eyebrow: '',
        covered: true,
        at: new Date(REVEAL).toISOString(),
        localDateTime: '2026-12-18T07:00',
      },
    });
    const txt = await text('/api/v1/next.txt?deck=surprise');
    expect(txt.body).toBe('A surprise\nIn 13 days\nRevealed on 18 December\nA surprise for Ben\n');
    // Its own members, across all their decks, get the same.
    const mine = await call('/api/v1/next', { cookie: ana.cookie });
    expect(JSON.stringify(mine.body)).not.toMatch(SECRET);
  });

  it('shows the cover to its members on the public page too, with a word for them', async () => {
    for (const who of [ana, ben, cy]) {
      const page = await text('/d/surprise', who);
      expect(page.body, who.name).not.toMatch(SECRET);
      expect(page.body, who.name).toContain(
        'Surprises stay covered here until they are revealed, for you too.',
      );
    }
  });

  it('gives a viewer the cover in the management app, and owners and editors everything', async () => {
    const asViewer = await call(`/api/decks/${deck.id}`, { cookie: ben.cookie });
    expect(asViewer.status).toBe(200);
    expect(JSON.stringify(asViewer.body)).not.toMatch(SECRET);
    expect((asViewer.body as Deck).events.find((e) => e.id === tripId)).toMatchObject({
      headline: 'A surprise',
      reveal: secretTrip.reveal,
      images: [],
    });
    const listed = await call('/api/decks', { cookie: ben.cookie });
    expect(JSON.stringify(listed.body)).not.toMatch(SECRET);
    for (const who of [ana, cy]) {
      const full = await call(`/api/decks/${deck.id}`, { cookie: who.cookie });
      expect((full.body as Deck).events.find((e) => e.id === tripId)?.headline, who.name).toBe(
        'SECRET-HEADLINE',
      );
    }
  });

  it('covers it for someone who joins as a viewer by link', async () => {
    const dee = await signUp('dee@example.com', 'Dee');
    const link = await call(`/api/decks/${deck.id}/invites`, {
      method: 'POST',
      cookie: ana.cookie,
      json: { role: 'viewer' },
    });
    expect(link.status).toBe(201);
    const url = (link.body as { link: string }).link;
    const token = url.slice(url.lastIndexOf('/') + 1);
    const joined = await call(`/api/join/${token}`, { method: 'POST', cookie: dee.cookie });
    expect(joined.status).toBe(200);
    expect(JSON.stringify(joined.body)).not.toMatch(SECRET);
  });

  it('sends webhooks nothing of it, and tells of the reveal when it comes', async () => {
    await call(`/api/decks/${deck.id}/webhook`, {
      method: 'PUT',
      cookie: ana.cookie,
      json: { url: 'https://hooks.example.com/a' },
    });
    const run = (at: number) =>
      sendDueWebhooks({ db, baseUrl: BASE, now: at, fetcher, box, retryAfterMs: 0 });
    expect(await run(REVEAL - 1000)).toBe(0);
    expect(await run(REVEAL + 1000)).toBe(1);
    const body = (await hooks[0]?.json()) as { type: string; moment: { headline: string } };
    expect(hooks[0]?.headers.get('daymark-event')).toBe('moment.revealed');
    expect(body).toMatchObject({
      type: 'moment.revealed',
      moment: { headline: 'SECRET-HEADLINE', covered: false },
    });
  });
});

describe('at the reveal', () => {
  it('sends the moment whole, marked for its doors to open once', async () => {
    clock = REVEAL;
    const page = await text(`/d/surprise/${tripId}`);
    expect(page.body).toContain('SECRET-HEADLINE');
    expect(page.body).toContain(`data-revealed="${tripId}"`);
    expect(page.body).not.toContain('data-covered');
    const feed = await text('/d/surprise/calendar.ics');
    expect(feed.body).toContain('SECRET-HEADLINE');
    const viewer = await call(`/api/decks/${deck.id}`, { cookie: ben.cookie });
    expect(JSON.stringify(viewer.body)).toContain('SECRET-HEADLINE');
  });
});

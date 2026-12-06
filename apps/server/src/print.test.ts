// M37: the print kit. Owners and editors print; viewers get 403 and anyone else 404. What goes on
// paper comes from the deck as visitors see it, so a covered moment prints as its cover only.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { DEFAULT_SETTINGS, DEFAULT_PRINT, type Deck } from '@daymark/core';
import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { woffFaces, type PrintSpec } from '@daymark/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import { printInput, PrintRefused } from './print';
import { joining } from './test-accounts';

const BASE = new URL('http://localhost:3000');
const PASSWORD = 'correct horse battery';
/** 5 December 2026, noon in Copenhagen. */
const NOW = Date.parse('2026-12-05T11:00:00Z');
const SECRET = /SECRET|14 February|images\.example\.com|photos\//;

const require = createRequire(import.meta.url);
const faces = woffFaces(async (file) => {
  const id = /^(.*?)-latin/.exec(file)?.[1] ?? '';
  try {
    const dir = join(dirname(require.resolve(`@fontsource/${id}/package.json`)), 'files');
    return new Uint8Array(await readFile(join(dir, file)));
  } catch {
    return null;
  }
});

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let ana: Who;
let ben: Who;
let cy: Who;
let dee: Who;
let deck: Deck;

async function request(path: string, init: { method?: string; json?: unknown; cookie?: string }) {
  const headers: Record<string, string> = { origin: BASE.origin };
  if (init.cookie) headers.cookie = init.cookie;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, {
    method: init.method ?? 'GET',
    headers,
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
  });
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

const surprise = {
  localDateTime: '2027-02-14T09:40',
  timeZone: 'Europe/Copenhagen',
  reveal: { localDateTime: '2026-12-18T07:00', timeZone: 'Europe/Copenhagen' },
  eyebrow: 'SECRET-EYEBROW',
  headline: 'SECRET-HEADLINE',
  images: [
    { source: { kind: 'url', url: 'https://images.example.com/SECRET.jpg' }, alt: 'SECRET' },
  ],
};
const newYear = {
  localDateTime: '2027-01-01T00:00',
  timeZone: 'Europe/Copenhagen',
  headline: 'New year',
};

beforeEach(async () => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({
    db,
    baseUrl: BASE,
    secret: 'a test secret that is long enough to sign sessions',
    mode: 'multi-user',
    rateLimit: false,
  });
  app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', now: () => NOW, faces });
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
  cy = await signUp('cy@example.com', 'Cy');
  dee = await signUp('dee@example.com', 'Dee');
  const made = await request('/api/decks', {
    method: 'POST',
    cookie: ana.cookie,
    json: { name: 'Advent for Ben', events: [surprise, newYear] },
  });
  deck = (await made.json()) as Deck;
  for (const [who, role] of [
    [ben, 'viewer'],
    [cy, 'editor'],
  ] as const) {
    await request(`/api/decks/${deck.id}/members`, {
      method: 'POST',
      cookie: ana.cookie,
      json: { email: who.email, role },
    });
  }
});
afterEach(() => close());

const pdf = (who: Who, query = 'kind=poster&size=a4') =>
  request(`/api/decks/${deck.id}/print.pdf?${query}`, { cookie: who.cookie });

describe('who may print', () => {
  it('lets owners and editors download a PDF', async () => {
    for (const who of [ana, cy]) {
      const res = await pdf(who);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/pdf');
      expect(res.headers.get('content-disposition')).toBe(
        'attachment; filename="advent-for-ben-poster.pdf"',
      );
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(new TextDecoder().decode(bytes.subarray(0, 8))).toBe('%PDF-1.4');
    }
  });

  it('refuses a viewer, and answers anyone else as if the deck were missing', async () => {
    expect((await pdf(ben)).status).toBe(403);
    expect((await pdf(dee)).status).toBe(404);
    const svg = await request(`/api/decks/${deck.id}/print.svg?kind=cards`, { cookie: dee.cookie });
    expect(svg.status).toBe(404);
    expect((await request(`/api/decks/${deck.id}/print.pdf`, {})).status).toBe(401);
  });

  it('answers a removed member as a stranger', async () => {
    await request(`/api/decks/${deck.id}/members/${cy.id}`, {
      method: 'DELETE',
      cookie: ana.cookie,
    });
    expect((await pdf(cy)).status).toBe(404);
  });

  it('still prints for the owner of a private or disabled deck', async () => {
    await request(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { access: 'private', enabled: false },
    });
    expect((await pdf(ana)).status).toBe(200);
  });
});

describe('what prints', () => {
  it('draws each kind, and the preview as SVG', async () => {
    for (const kind of ['poster', 'cards', 'advent']) {
      expect((await pdf(ana, `kind=${kind}&size=a3`)).status, kind).toBe(200);
      const svg = await request(`/api/decks/${deck.id}/print.svg?kind=${kind}`, {
        cookie: ana.cookie,
      });
      expect(svg.headers.get('content-type')).toBe('image/svg+xml');
      expect(await svg.text()).toMatch(/^<svg /);
    }
  });

  it('answers 404 for a moment not in the deck, and 400 without advent doors', async () => {
    expect((await pdf(ana, 'kind=poster&moment=nope')).status).toBe(404);
    const plain = await request('/api/decks', {
      method: 'POST',
      cookie: ana.cookie,
      json: { name: 'Plain', events: [newYear] },
    });
    const id = ((await plain.json()) as Deck).id;
    const res = await request(`/api/decks/${id}/print.pdf?kind=advent`, { cookie: ana.cookie });
    expect(res.status).toBe(400);
  });

  it('prints a covered moment as its cover, on a poster, a card and a door', () => {
    const coveredId = deck.events.find((e) => e.reveal)?.id ?? '';
    const specs: PrintSpec[] = [
      printInput(
        deck,
        DEFAULT_SETTINGS,
        { ...DEFAULT_PRINT, moment: coveredId, days: true },
        BASE,
        NOW,
      ).spec,
      printInput(deck, DEFAULT_SETTINGS, { ...DEFAULT_PRINT, kind: 'cards' }, BASE, NOW).spec,
      printInput(deck, DEFAULT_SETTINGS, { ...DEFAULT_PRINT, kind: 'advent' }, BASE, NOW).spec,
    ];
    for (const spec of specs) expect(JSON.stringify(spec)).not.toMatch(SECRET);
    expect(specs[0]).toMatchObject({
      kind: 'poster',
      photo: null,
      moment: {
        title: 'A surprise',
        date: 'Revealed on 18 December',
        days: null,
        covered: true,
        url: `${BASE.origin}/d/${deck.id}/${coveredId}`,
      },
    });
    expect(specs[2]).toMatchObject({
      kind: 'advent',
      doors: [{ day: '18', url: `${BASE.origin}/d/${deck.id}/${coveredId}` }],
    });
  });

  it('cuts no photograph for a covered moment, and the uploaded one once it opens', () => {
    const withUpload: Deck = {
      ...deck,
      events: deck.events.map((e) =>
        e.reveal
          ? {
              ...e,
              images: [
                {
                  ...(e.images[0] as Deck['events'][number]['images'][number]),
                  source: { kind: 'upload', key: 'photos/SECRET' },
                  focus: { x: 0.2, y: 0.8 },
                },
              ],
            }
          : e,
      ),
    };
    const coveredId = deck.events.find((e) => e.reveal)?.id ?? null;
    const options = { ...DEFAULT_PRINT, moment: coveredId };
    expect(printInput(withUpload, DEFAULT_SETTINGS, options, BASE, NOW).photo).toBeNull();
    const after = Date.parse('2026-12-20T10:00:00Z');
    const opened = printInput(
      withUpload,
      DEFAULT_SETTINGS,
      { ...options, days: true },
      BASE,
      after,
    );
    expect(opened.photo).toMatchObject({
      key: 'photos/SECRET/2048.webp',
      focus: { x: 0.2, y: 0.8 },
      width: 1431,
    });
    expect(opened.spec).toMatchObject({
      moment: {
        title: 'SECRET-HEADLINE',
        date: 'Sunday 14 February 2027 · 09:40',
        days: '56 days to go, as of 20 December 2026',
      },
    });
  });

  it('prints the deck’s own photograph for a moment without one (M44)', () => {
    const plain = deck.events.find((e) => !e.reveal);
    const withBackdrop: Deck = {
      ...deck,
      images: [
        {
          id: 'fjord',
          source: { kind: 'upload', key: 'decks/fjord' },
          focus: { x: 0.3, y: 0.4 },
        },
      ],
      events: deck.events.map((e) => ({ ...e, images: [] })),
    };
    const poster = printInput(
      withBackdrop,
      DEFAULT_SETTINGS,
      { ...DEFAULT_PRINT, moment: plain?.id ?? null },
      BASE,
      NOW,
    );
    expect(poster.photo).toMatchObject({ key: 'decks/fjord/2048.webp', focus: { x: 0.3, y: 0.4 } });
  });

  it('refuses a poster for a deck with no moments', () => {
    const empty = { ...deck, events: [] };
    expect(() => printInput(empty, DEFAULT_SETTINGS, DEFAULT_PRINT, BASE, NOW)).toThrow(
      PrintRefused,
    );
  });
});

describe('advent doors', () => {
  it('leave out a moment visitors can’t open', () => {
    const hidden = {
      ...deck,
      events: deck.events.map((e) => (e.reveal ? { ...e, visible: false } : e)),
    };
    expect(() =>
      printInput(hidden, DEFAULT_SETTINGS, { ...DEFAULT_PRINT, kind: 'advent' }, BASE, NOW),
    ).toThrow(PrintRefused);
  });
});

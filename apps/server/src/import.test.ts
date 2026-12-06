// M39: import from a calendar file, a birthday list, contacts or a calendar link. The outside
// world is a fake fetcher; the link guard is also checked against Node's pinned fetcher.
import type { Deck, ImportCandidate } from '@daymark/core';
import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import { readCalendarLink } from './import';
import { joining } from './test-accounts';
import { pinnedFetcher } from './webhook-node';
import { LocalAddressError, type Fetcher } from './webhooks';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
const T0 = Date.parse('2026-12-06T12:00:00Z');
const CPH = 'Europe/Copenhagen';

type Who = User & { cookie: string };
type Preview = { candidates: ImportCandidate[]; skipped: number };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let ana: Who;
let ben: Who;
let calls: { request: Request; publicOnly: boolean }[] = [];
let answer: (request: Request) => Response | Promise<Response> = () => new Response('');
const fetcher: Fetcher = async (request, options) => {
  calls.push({ request, publicOnly: options?.publicOnly ?? false });
  return answer(request);
};

const CALENDAR = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:lisbon',
  'SUMMARY:Lisbon trip',
  'LOCATION:Lisbon',
  'DTSTART;TZID=Europe/Lisbon:20270514T091500',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:party',
  'SUMMARY:Garden party',
  'DTSTART:20270601T170000Z',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

async function call(
  path: string,
  init: { method?: string; json?: unknown; cookie?: string; token?: string } = {},
): Promise<{ status: number; body: unknown }> {
  const headers: Record<string, string> = {};
  if (!init.token) headers.origin = BASE.origin;
  if (init.cookie) headers.cookie = init.cookie;
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  const res = await app.request(path, {
    method: init.method ?? (init.json === undefined ? 'GET' : 'POST'),
    headers,
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : null };
}

async function signUp(email: string, name: string): Promise<Who> {
  const via = await joining(auth, db, email, name, PASSWORD);
  const res = await app.request(via.path, {
    method: 'POST',
    headers: { origin: BASE.origin, 'content-type': 'application/json' },
    body: JSON.stringify(via.json),
  });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .find((c) => c.startsWith('daymark.session_token='));
  if (!cookie) throw new Error(`Sign-up failed: ${String(res.status)}`);
  const me = (await call('/api/me', { cookie })).body as User;
  return { ...me, cookie };
}

beforeEach(async () => {
  calls = [];
  answer = () => new Response(CALENDAR, { headers: { 'content-type': 'text/calendar' } });
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user', rateLimit: false });
  app = createApp({
    db,
    auth,
    baseUrl: BASE,
    mode: 'multi-user',
    now: () => T0,
    webhookFetcher: fetcher,
  });
  // The first account is the admin; Ana and Ben are ordinary owners.
  await signUp('cy@example.com', 'Cy');
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
});
afterEach(() => close());

async function anasDeck(): Promise<Deck> {
  const made = await call('/api/decks', {
    cookie: ana.cookie,
    json: {
      name: 'Summer',
      events: [
        { localDateTime: '2027-05-14T10:00', timeZone: 'Europe/Lisbon', headline: 'Lisbon trip' },
      ],
    },
  });
  return made.body as Deck;
}

const readFile = (who: Who, extra: Record<string, unknown> = {}) =>
  call('/api/import/read', {
    cookie: who.cookie,
    json: { source: { kind: 'ics', text: CALENDAR }, timeZone: CPH, ...extra },
  });

describe('reading a file', () => {
  it('answers moments to choose from and keeps nothing', async () => {
    const res = await readFile(ana);
    expect(res.status).toBe(200);
    const { candidates } = res.body as Preview;
    expect(candidates.map((c) => [c.headline, c.localDateTime, c.timeZone, c.eyebrow])).toEqual([
      ['Lisbon trip', '2027-05-14T09:15', 'Europe/Lisbon', 'Lisbon'],
      ['Garden party', '2027-06-01T19:00', CPH, null],
    ]);
    expect((await call('/api/decks', { cookie: ana.cookie })).body).toEqual([]);
  });

  it('marks what the deck already holds, for its editors only', async () => {
    const deck = await anasDeck();
    const res = await readFile(ana, { deck: deck.id });
    expect((res.body as Preview).candidates.map((c) => c.duplicate)).toEqual([true, false]);
    // Someone who isn't a member can't learn of the deck; a viewer can't add to it.
    expect((await readFile(ben, { deck: deck.id })).status).toBe(404);
    await call(`/api/decks/${deck.id}/members`, {
      cookie: ana.cookie,
      json: { email: 'ben@example.com', role: 'viewer' },
    });
    expect((await readFile(ben, { deck: deck.id })).status).toBe(403);
  });

  it('reads birthdays from CSV and contacts', async () => {
    const csv = await call('/api/import/read', {
      cookie: ana.cookie,
      json: {
        source: { kind: 'csv', text: 'Name,Birthday\nKim Hale,03/04/1990' },
        timeZone: CPH,
        dayFirst: false,
      },
    });
    expect((csv.body as Preview).candidates[0]).toMatchObject({
      headline: 'Kim Hale turns {years}',
      localDateTime: '1990-03-04T00:00',
      repeat: { every: 'year', startYear: 1990 },
    });
    const vcf = await call('/api/import/read', {
      cookie: ana.cookie,
      json: {
        source: { kind: 'vcf', text: 'BEGIN:VCARD\r\nFN:Bo Lund\r\nBDAY:--0702\r\nEND:VCARD' },
        timeZone: CPH,
      },
    });
    expect((vcf.body as Preview).candidates[0]?.headline).toBe('Bo Lund’s birthday');
  });

  it('answers a file that isn’t what it says with words, not an error', async () => {
    const res = await call('/api/import/read', {
      cookie: ana.cookie,
      json: { source: { kind: 'ics', text: 'Name,Birthday' }, timeZone: CPH },
    });
    expect(res).toEqual({
      status: 400,
      body: { error: 'That isn’t a calendar file (.ics)', code: 'import' },
    });
  });

  it('is for people signed in, not tokens', async () => {
    expect((await call('/api/import/read', { json: {} })).status).toBe(401);
    const made = await call('/api/tokens', {
      cookie: ana.cookie,
      json: { name: 'Script', scope: 'write', expiresInDays: null },
    });
    const { secret } = made.body as { secret: string };
    const res = await call('/api/import/read', {
      token: secret,
      json: { source: { kind: 'ics', text: CALENDAR }, timeZone: CPH },
    });
    expect(res.status).toBe(403);
  });
});

describe('reading a link', () => {
  const readLink = (url: string) =>
    call('/api/import/read', {
      cookie: ana.cookie,
      json: { source: { kind: 'link', url }, timeZone: CPH },
    });

  it('reads it once, public addresses only, webcal as https', async () => {
    const res = await readLink('webcal://calendar.example.com/family.ics');
    expect(res.status).toBe(200);
    expect((res.body as Preview).candidates).toHaveLength(2);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.request.url).toBe('https://calendar.example.com/family.ics');
    expect(calls[0]?.request.redirect).toBe('manual');
    expect(calls[0]?.publicOnly).toBe(true);
  });

  it('refuses local addresses before calling, and when the fetcher finds one', async () => {
    for (const url of [
      'http://localhost:3000/x.ics',
      'http://127.0.0.1/x.ics',
      'http://[::1]/x.ics',
      'http://192.168.1.10/x.ics',
      'http://169.254.169.254/latest/meta-data',
      'http://nas.local/x.ics',
      'http://intranet/x.ics',
      'file:///etc/passwd',
      'https://user:pw@example.com/x.ics',
    ]) {
      expect((await readLink(url)).status, url).toBe(400);
    }
    expect(calls).toHaveLength(0);
    answer = () => {
      throw new LocalAddressError();
    };
    const res = await readLink('https://rebinding.example.com/x.ics');
    expect(res.body).toMatchObject({ error: expect.stringMatching(/local network/) });
  });

  it('follows a few redirects, each checked again, and none to a local address', async () => {
    answer = (r) =>
      r.url.endsWith('/old.ics')
        ? new Response(null, { status: 301, headers: { location: '/new.ics' } })
        : r.url.endsWith('/new.ics')
          ? new Response(CALENDAR)
          : new Response(null, { status: 302, headers: { location: 'http://10.0.0.5/x.ics' } });
    expect((await readLink('https://example.com/old.ics')).status).toBe(200);
    expect(calls.map((c) => c.request.url)).toEqual([
      'https://example.com/old.ics',
      'https://example.com/new.ics',
    ]);
    calls = [];
    expect((await readLink('https://example.com/sneaky.ics')).status).toBe(400);
    expect(calls).toHaveLength(1);
    answer = () => new Response(null, { status: 302, headers: { location: 'http://[' } });
    expect((await readLink('https://example.com/broken')).status).toBe(400);
    answer = () => new Response(null, { status: 302, headers: { location: '/again' } });
    expect((await readLink('https://example.com/loop')).body).toMatchObject({
      error: expect.stringMatching(/too many/),
    });
  });

  it('refuses an answer that is too large or isn’t a calendar', async () => {
    answer = () => new Response('BEGIN:VCALENDAR\r\n' + 'X'.repeat(2_000_001));
    expect((await readLink('https://example.com/huge.ics')).body).toMatchObject({
      error: expect.stringMatching(/too large/),
    });
    answer = () => new Response('<html>Sign in</html>');
    expect((await readLink('https://example.com/page')).status).toBe(400);
    answer = () => new Response('gone', { status: 404 });
    expect((await readLink('https://example.com/gone.ics')).body).toMatchObject({
      error: 'That link answered 404, not a calendar',
    });
  });

  it('gives up on a link that takes too long', async () => {
    const slow: Fetcher = (request) =>
      new Promise((_, reject) => {
        request.signal.addEventListener('abort', () => reject(request.signal.reason as Error));
      });
    await expect(readCalendarLink(slow, 'https://example.com/slow.ics', 20)).rejects.toMatchObject({
      status: 400,
    });
  });

  it('on Node, refuses a name that resolves to a local address', async () => {
    const fetchNode = pinnedFetcher(async () => [{ address: '127.0.0.1', family: 4 }]);
    await expect(
      readCalendarLink(fetchNode, 'https://calendar.example.com/x.ics'),
    ).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe('saving', () => {
  const lisbon = {
    localDateTime: '2027-05-14T09:15',
    timeZone: 'Europe/Lisbon',
    headline: 'Lisbon trip',
    eyebrow: 'Lisbon',
    repeat: null,
  };
  const ana30 = {
    localDateTime: '1996-08-01T00:00',
    timeZone: CPH,
    headline: 'Ana turns {years}',
    eyebrow: 'Birthday',
    repeat: { every: 'year', startYear: 1996 },
  };

  it('adds the chosen moments to a deck after its own', async () => {
    const deck = await anasDeck();
    const res = await call('/api/import', {
      cookie: ana.cookie,
      json: { deck: deck.id, events: [lisbon, ana30] },
    });
    expect(res).toEqual({ status: 201, body: { deck: deck.id, added: 2 } });
    const after = (await call(`/api/decks/${deck.id}`, { cookie: ana.cookie })).body as Deck;
    expect(after.events.map((e) => [e.headline, e.repeat])).toEqual([
      ['Lisbon trip', undefined],
      ['Lisbon trip', undefined],
      ['Ana turns {years}', { every: 'year', startYear: 1996 }],
    ]);
  });

  it('makes a new deck of them', async () => {
    const res = await call('/api/import', {
      cookie: ana.cookie,
      json: { name: 'Birthdays', events: [ana30] },
    });
    expect(res.status).toBe(201);
    const { deck: id } = res.body as { deck: string };
    const deck = (await call(`/api/decks/${id}`, { cookie: ana.cookie })).body as Deck;
    expect(deck).toMatchObject({
      name: 'Birthdays',
      access: 'private',
      events: [{ headline: 'Ana turns {years}' }],
    });
  });

  it('adds none when the deck has no room, and nothing to a deck that isn’t theirs', async () => {
    const deck = await anasDeck();
    const many = Array.from({ length: 100 }, () => lisbon);
    const full = await call('/api/import', {
      cookie: ana.cookie,
      json: { deck: deck.id, events: many },
    });
    expect(full).toMatchObject({ status: 409, body: { code: 'too-many-events' } });
    expect(
      ((await call(`/api/decks/${deck.id}`, { cookie: ana.cookie })).body as Deck).events,
    ).toHaveLength(1);
    expect(
      (await call('/api/import', { cookie: ben.cookie, json: { deck: deck.id, events: [lisbon] } }))
        .status,
    ).toBe(404);
  });

  it('takes only the plain fields of a moment, and a deck or a name', async () => {
    const deck = await anasDeck();
    const sneaky = {
      ...lisbon,
      images: [{ source: { kind: 'url', url: 'https://example.com/a.jpg' } }],
    };
    expect(
      (await call('/api/import', { cookie: ana.cookie, json: { deck: deck.id, events: [sneaky] } }))
        .status,
    ).toBe(400);
    expect(
      (await call('/api/import', { cookie: ana.cookie, json: { events: [lisbon] } })).status,
    ).toBe(400);
    expect(
      (await call('/api/import', { cookie: ana.cookie, json: { deck: deck.id, events: [] } }))
        .status,
    ).toBe(400);
  });

  it('closes to a removed member', async () => {
    const deck = await anasDeck();
    await call(`/api/decks/${deck.id}/members`, {
      cookie: ana.cookie,
      json: { email: 'ben@example.com', role: 'editor' },
    });
    expect(
      (await call('/api/import', { cookie: ben.cookie, json: { deck: deck.id, events: [lisbon] } }))
        .status,
    ).toBe(201);
    await call(`/api/decks/${deck.id}/members/${ben.id}`, { method: 'DELETE', cookie: ana.cookie });
    expect(
      (await call('/api/import', { cookie: ben.cookie, json: { deck: deck.id, events: [lisbon] } }))
        .status,
    ).toBe(404);
    expect((await readFile(ben, { deck: deck.id })).status).toBe(404);
  });
});

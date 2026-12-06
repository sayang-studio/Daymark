// M34: the day itself. A moment's programme is saved through the API, members only; on the day
// the public page, the moment link and the embed show it, the calendar feed carries its items, and
// a covered moment (M25) gives none of it away before its reveal.
import { embedPath, unzip, zip, type Deck } from '@daymark/core';
import type { Db } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import { joining } from './test-accounts';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
/** 12 June 2027 in Copenhagen (UTC+2): the wedding's day. */
const at = (local: string) => Date.parse(`${local}:00+02:00`);

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let clock = at('2027-06-01T12:00');
let cookie = '';
let deck: Deck;
let eventId = '';

async function request(path: string, init: { method?: string; json?: unknown; who?: string } = {}) {
  const headers: Record<string, string> = { origin: BASE.origin };
  const who = init.who ?? cookie;
  if (who) headers.cookie = who;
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
async function signUp(email: string, name: string): Promise<string> {
  // The first account signs up; later ones are made as if invited (M35).
  const via = await joining(auth, db, email, name, PASSWORD);
  const res = await request(via.path, {
    method: 'POST',
    json: via.json,
    who: '',
  });
  const found = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .find((c) => c.startsWith('daymark.session_token='));
  if (!found) throw new Error(`Sign-up failed: ${String(res.status)}`);
  return found;
}
/** What a visitor gets at `path`. */
async function visit(path: string) {
  const res = await request(path, { who: '' });
  return { status: res.status, body: await res.text() };
}

const programme = {
  from: '10:00',
  items: [
    { id: 'p1', time: '14:00', title: 'Ceremony', place: 'Linden Chapel', remind: true },
    { id: 'p2', time: '17:30', title: 'Dinner under the lindens' },
  ],
};

beforeEach(async () => {
  clock = at('2027-06-01T12:00');
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user', rateLimit: false });
  app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', now: () => clock });
  cookie = await signUp('ana@example.com', 'Ana');
  const made = await call('/api/decks', {
    method: 'POST',
    json: {
      name: 'Linden summer',
      events: [
        {
          localDateTime: '2027-06-12T14:00',
          timeZone: 'Europe/Copenhagen',
          headline: 'Mira and Jonas say yes',
          programme,
        },
      ],
    },
  });
  expect(made.status).toBe(201);
  deck = (
    await call(`/api/decks/${(made.body as Deck).id}`, {
      method: 'PATCH',
      json: { access: 'link', slug: 'linden' },
    })
  ).body as Deck;
  eventId = deck.events[0]?.id ?? '';
});
afterEach(() => close());

describe('the programme in the API', () => {
  it('is saved with the moment, changed whole and removed with null', async () => {
    expect(deck.events[0]?.programme).toEqual(programme);
    const path = `/api/decks/${deck.id}/events/${eventId}`;
    const changed = await call(path, {
      method: 'PATCH',
      json: { programme: { items: [{ id: 'p3', time: '09:00', title: 'Breakfast' }] } },
    });
    expect(changed.status).toBe(200);
    expect((changed.body as { programme: unknown }).programme).toEqual({
      items: [{ id: 'p3', time: '09:00', title: 'Breakfast' }],
    });
    const removed = await call(path, { method: 'PATCH', json: { programme: null } });
    expect(removed.body).not.toHaveProperty('programme');
  });

  it('refuses an item without a real time', async () => {
    const res = await call(`/api/decks/${deck.id}/events/${eventId}`, {
      method: 'PATCH',
      json: { programme: { items: [{ id: 'x', time: '25:00', title: 'Late' }] } },
    });
    expect(res.status).toBe(400);
  });

  it('is nobody else’s to read or change', async () => {
    const stranger = await signUp('ben@example.com', 'Ben');
    const path = `/api/decks/${deck.id}/events/${eventId}`;
    expect((await call(`/api/decks/${deck.id}`, { who: stranger })).status).toBe(404);
    const res = await call(path, { method: 'PATCH', json: { programme: null }, who: stranger });
    expect(res.status).toBe(404);
  });
});

describe('on the day', () => {
  it('counts down before the programme’s start, then shows it on every page', async () => {
    clock = at('2027-06-12T09:00');
    expect((await visit('/d/linden')).body).toContain('data-state="counting"');
    clock = at('2027-06-12T15:00');
    for (const path of ['/d/linden', `/d/linden/${eventId}`, `/d/linden/${eventId}?alone`]) {
      const page = await visit(path);
      expect(page.status, path).toBe(200);
      expect(page.body, path).toContain('data-state="day"');
      expect(page.body, path).toMatch(/is-now[^]*?Ceremony[^]*?is-next[^]*?Dinner/);
    }
    const embed = await visit(embedPath('linden', eventId));
    expect(embed.body).toContain('data-state="day"');
    expect(embed.body).toContain('Dinner under the lindens');
  });

  it('puts the items in the calendar feed and the moment’s file', async () => {
    const feed = await visit('/d/linden/calendar.ics');
    expect(feed.body).toContain('SUMMARY:Ceremony');
    expect(feed.body).toContain('LOCATION:Linden Chapel');
    expect(feed.body).toContain('DTSTART;TZID=Europe/Copenhagen:20270612T173000');
    const file = await visit(`/d/linden/calendar/${eventId}.ics`);
    expect(file.body).toContain('SUMMARY:Dinner under the lindens');
  });

  it('gives nothing away while the moment is covered', async () => {
    await call(`/api/decks/${deck.id}/events/${eventId}`, {
      method: 'PATCH',
      json: { reveal: { localDateTime: '2027-06-12T16:00', timeZone: 'Europe/Copenhagen' } },
    });
    clock = at('2027-06-12T15:00');
    for (const path of [
      '/d/linden',
      `/d/linden/${eventId}?alone`,
      embedPath('linden', eventId),
      '/d/linden/calendar.ics',
    ]) {
      expect((await visit(path)).body, path).not.toMatch(/Ceremony|Linden Chapel|Dinner/);
    }
    clock = at('2027-06-12T16:00');
    expect((await visit('/d/linden')).body).toMatch(/is-now[^]*?Ceremony/);
  });
});

describe('the programme in an export', () => {
  const importArchive = (body: Uint8Array) =>
    app.request('/api/decks/import', {
      method: 'POST',
      headers: { origin: BASE.origin, cookie, 'content-type': 'application/zip' },
      body: body as Uint8Array<ArrayBuffer>,
    });

  it('travels with the moment (version 7); a version 6 file imports without one', async () => {
    const res = await request(`/api/decks/${deck.id}/export`);
    const archive = new Uint8Array(await res.arrayBuffer());
    const json = new TextDecoder().decode((await unzip(archive)).get('deck.json'));
    const doc = JSON.parse(json) as {
      version: number;
      deck: { events: { programme?: unknown }[] };
    };
    expect(doc.version).toBeGreaterThanOrEqual(7);
    expect(doc.deck.events[0]?.programme).toEqual(programme);

    const copy = await importArchive(archive);
    expect(copy.status).toBe(201);
    expect(((await copy.json()) as Deck).events[0]?.programme).toEqual(programme);

    const v6 = JSON.stringify({ ...doc, version: 6 });
    const old = await importArchive(
      zip([{ name: 'deck.json', data: new TextEncoder().encode(v6) }]),
    );
    expect(old.status).toBe(201);
    expect(((await old.json()) as Deck).events[0]?.programme).toBeUndefined();
  });
});

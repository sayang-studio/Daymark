import type { Deck, DeckEvent } from '@daymark/core';
import { createUser, openDatabase, type Db, type User } from '@daymark/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';

let db: Db;
let close: () => void;
let ana: User;
let ben: User;
let admin: User;
let app: ReturnType<typeof createApp>;

// Stands in for M3's sessions: the test names the user in a header.
const users = new Map<string, User>();

beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  ana = createUser(db, { email: 'ana@example.com', name: 'Ana', role: 'user' });
  ben = createUser(db, { email: 'ben@example.com', name: 'Ben', role: 'user' });
  admin = createUser(db, { email: 'cy@example.com', name: 'Cy', role: 'admin' });
  for (const u of [ana, ben, admin]) users.set(u.id, u);
  app = createApp({
    db,
    authenticate: (req) => users.get(req.headers.get('x-test-user') ?? '') ?? null,
  });
});
afterEach(() => close());

async function call(as: User | null, method: string, path: string, json?: unknown) {
  const headers: Record<string, string> = {};
  if (as) headers['x-test-user'] = as.id;
  if (json !== undefined) headers['content-type'] = 'application/json';
  const res = await app.request(path, {
    method,
    headers,
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text ? (JSON.parse(text) as unknown) : null,
    headers: res.headers,
  };
}

const event = {
  localDateTime: '2027-01-01T00:00',
  timeZone: 'Europe/Copenhagen',
  headline: 'Counting down to midnight, together',
};

describe('health', () => {
  it('answers without signing in', async () => {
    expect(await call(null, 'GET', '/api/health')).toMatchObject({
      status: 200,
      body: { status: 'ok' },
    });
  });
});

describe('the API', () => {
  it('needs a signed-in user', async () => {
    expect((await call(null, 'GET', '/api/decks')).status).toBe(401);
    expect((await call(null, 'POST', '/api/decks', { name: 'x' })).status).toBe(401);
  });

  it('builds a deck: create, add events, edit, reorder, duplicate, delete', async () => {
    const created = await call(ana, 'POST', '/api/decks', { name: 'Winter' });
    expect(created.status).toBe(201);
    const deck = created.body as Deck;

    const a = (await call(ana, 'POST', `/api/decks/${deck.id}/events`, event)).body as DeckEvent;
    const b = (
      await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
        ...event,
        headline: 'Lisbon',
        route: { from: 'AAL', to: 'LIS' },
        images: [{ source: { kind: 'url', url: 'https://images.example.com/sea.jpg' } }],
      })
    ).body as DeckEvent;
    expect(b.route).toEqual({ from: 'AAL', to: 'LIS' });

    const patched = await call(ana, 'PATCH', `/api/decks/${deck.id}/events/${a.id}`, {
      eyebrow: 'Aalborg',
      visible: false,
    });
    expect(patched.body).toMatchObject({ eyebrow: 'Aalborg', visible: false });

    expect(
      (await call(ana, 'PUT', `/api/decks/${deck.id}/events/order`, { ids: [b.id, a.id] })).status,
    ).toBe(204);
    const copy = await call(ana, 'POST', `/api/decks/${deck.id}/events/${b.id}/duplicate`);
    expect(copy.status).toBe(201);

    const settings = await call(ana, 'PATCH', `/api/decks/${deck.id}`, {
      slug: 'winter',
      access: 'link',
      order: 'manual',
    });
    expect(settings.body).toMatchObject({ slug: 'winter', access: 'link', order: 'manual' });

    const full = (await call(ana, 'GET', `/api/decks/${deck.id}`)).body as Deck;
    expect(full.events.map((e) => e.headline)).toEqual(['Lisbon', 'Lisbon', event.headline]);

    expect((await call(ana, 'DELETE', `/api/decks/${deck.id}/events/${a.id}`)).status).toBe(204);
    const dup = (await call(ana, 'POST', `/api/decks/${deck.id}/duplicate`)).body as Deck;
    expect(dup.name).toBe('Winter (copy)');
    expect((await call(ana, 'PUT', '/api/decks/order', { ids: [dup.id, deck.id] })).status).toBe(
      204,
    );
    expect(((await call(ana, 'GET', '/api/decks')).body as Deck[]).map((d) => d.id)).toEqual([
      dup.id,
      deck.id,
    ]);
    expect((await call(ana, 'DELETE', `/api/decks/${deck.id}`)).status).toBe(204);
    expect((await call(ana, 'GET', `/api/decks/${deck.id}`)).status).toBe(404);
  });

  it('answers 404 for another owner’s deck, whatever the request', async () => {
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Winter' })).body as Deck;
    const ev = (await call(ana, 'POST', `/api/decks/${deck.id}/events`, event)).body as DeckEvent;
    const tries: [string, string, unknown?][] = [
      ['GET', `/api/decks/${deck.id}`],
      ['PATCH', `/api/decks/${deck.id}`, { name: 'Mine' }],
      ['DELETE', `/api/decks/${deck.id}`],
      ['POST', `/api/decks/${deck.id}/duplicate`],
      ['POST', `/api/decks/${deck.id}/events`, event],
      ['PUT', `/api/decks/${deck.id}/events/order`, { ids: [ev.id] }],
      ['PATCH', `/api/decks/${deck.id}/events/${ev.id}`, { headline: 'Mine' }],
      ['DELETE', `/api/decks/${deck.id}/events/${ev.id}`],
      ['POST', `/api/decks/${deck.id}/events/${ev.id}/duplicate`],
    ];
    for (const [method, path, json] of tries) {
      expect({ method, path, status: (await call(ben, method, path, json)).status }).toEqual({
        method,
        path,
        status: 404,
      });
    }
    expect((await call(ben, 'GET', '/api/decks')).body).toEqual([]);
    const still = (await call(ana, 'GET', `/api/decks/${deck.id}`)).body as Deck;
    expect(still).toMatchObject({
      name: 'Winter',
      events: [{ id: ev.id, headline: event.headline }],
    });
  });

  it('explains what is wrong with a request', async () => {
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Winter' })).body as Deck;
    const bad = await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
      ...event,
      localDateTime: '2027-02-30T10:00',
      timeZone: 'Mars/Olympus',
    });
    expect(bad.status).toBe(400);
    const paths = (bad.body as { issues: { path: string }[] }).issues.map((i) => i.path).sort();
    expect(paths).toEqual(['localDateTime', 'timeZone']);
    expect((await call(ana, 'PATCH', `/api/decks/${deck.id}`, { owner: ben.id })).status).toBe(400);
    expect((await call(ana, 'PUT', '/api/decks/order', { ids: [] })).status).toBe(400);
  });

  it('only takes JSON bodies', async () => {
    const res = await app.request('/api/decks', {
      method: 'POST',
      headers: { 'x-test-user': ana.id, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'name=Winter',
    });
    expect(res.status).toBe(415);
    const broken = await app.request('/api/decks', {
      method: 'POST',
      headers: { 'x-test-user': ana.id, 'content-type': 'application/json' },
      body: '{',
    });
    expect(broken.status).toBe(400);
  });

  it('answers 409 when a short link is taken', async () => {
    const mine = (await call(ana, 'POST', '/api/decks', { name: 'Winter' })).body as Deck;
    const theirs = (await call(ben, 'POST', '/api/decks', { name: 'Winter' })).body as Deck;
    await call(ana, 'PATCH', `/api/decks/${mine.id}`, { slug: 'winter' });
    const taken = await call(ben, 'PATCH', `/api/decks/${theirs.id}`, { slug: 'winter' });
    expect(taken).toMatchObject({ status: 409, body: { code: 'slug-taken' } });
  });

  it('lets everyone read settings and only admins change them', async () => {
    expect((await call(ana, 'GET', '/api/settings')).body).toMatchObject({
      registration: 'closed',
    });
    expect((await call(ana, 'PATCH', '/api/settings', { registration: 'open' })).status).toBe(403);
    const changed = await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    expect(changed.body).toMatchObject({ registration: 'open' });
  });

  it('sends security headers, and 404 for unknown paths only once signed in', async () => {
    expect((await call(null, 'GET', '/api/nothing-here')).status).toBe(401);
    const res = await call(ana, 'GET', '/api/nothing-here');
    expect(res).toMatchObject({ status: 404, body: { error: 'Not found' } });
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

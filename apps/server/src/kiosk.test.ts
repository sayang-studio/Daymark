// M36: TV and kiosk mode. `/d/<deck>?kiosk` is the deck page without controls, behind exactly the
// deck's own access; `/d/<deck>/kiosk.json` tells a screen when its deck changed or closed.
import { unzip, zip, type Deck } from '@daymark/core';
import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import { addToDeck, joining } from './test-accounts';

const BASE = new URL('http://localhost:3000');
const PASSWORD = 'correct horse battery';
const NOW = Date.parse('2026-12-05T11:00:00Z');
const BROWSER = 'Mozilla/5.0 (Linux; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) TV Safari';

type Who = User & { cookie: string };

let db: Db;
let auth: Auth;
let close: () => void;
let app: ReturnType<typeof createApp>;
let ana: Who;
let ben: Who;
let deck: Deck;

async function request(
  path: string,
  init: { method?: string; json?: unknown; cookie?: string; form?: string } = {},
) {
  const headers: Record<string, string> = { origin: BASE.origin, 'user-agent': BROWSER };
  if (init.cookie) headers.cookie = init.cookie;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  if (init.form !== undefined) headers['content-type'] = 'application/x-www-form-urlencoded';
  return app.request(path, {
    method: init.method ?? 'GET',
    headers,
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
    ...(init.form === undefined ? {} : { body: init.form }),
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
async function page(path: string, cookie?: string) {
  const res = await request(path, cookie ? { cookie } : {});
  const html = await res.text();
  // The body alone: the page's stylesheet names every class.
  return { status: res.status, html: html.slice(html.indexOf('<body>')), headers: res.headers };
}
const patch = (json: unknown) =>
  call(`/api/decks/${deck.id}`, { method: 'PATCH', cookie: ana.cookie, json });

beforeEach(async () => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({
    db,
    baseUrl: BASE,
    secret: 'a test secret that is long enough to sign sessions',
    mode: 'multi-user',
    rateLimit: false,
  });
  app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', now: () => NOW });
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
  const made = await call('/api/decks', {
    method: 'POST',
    cookie: ana.cookie,
    json: {
      name: 'Northern lights',
      events: [
        { localDateTime: '2027-01-22T21:00', timeZone: 'Europe/Oslo', headline: 'Aurora' },
        { localDateTime: '2027-02-10T08:00', timeZone: 'Europe/Oslo', headline: 'Dog sledding' },
      ],
    },
  });
  expect(made.status).toBe(201);
  deck = made.body as Deck;
  await patch({ access: 'link', slug: 'aurora' });
});
afterEach(() => close());

describe('the kiosk page', () => {
  it('is the deck without its controls, moving on at the deck’s pace', async () => {
    expect(deck.kioskSeconds).toBe(60);
    const tv = await page('/d/aurora?kiosk');
    expect(tv.status).toBe(200);
    expect(tv.html).toContain('dm-kiosk');
    expect(tv.html).toContain('data-kiosk="60"');
    expect(tv.html).toContain('data-kiosk-poll="/d/aurora/kiosk.json"');
    expect(tv.html).toContain('Aurora');
    for (const control of [
      'data-all',
      'dm-dots',
      'dm-arrows',
      'dm-made',
      'data-cal',
      'dm-install',
    ]) {
      expect(tv.html, control).not.toContain(control);
    }
    // Kept offline like the deck page (M19), under its own address.
    expect(tv.headers.get('x-daymark-offline')).toBe('keep');

    expect((await patch({ kioskSeconds: 300 })).status).toBe(200);
    expect((await page('/d/aurora?kiosk')).html).toContain('data-kiosk="300"');
    expect((await patch({ kioskSeconds: 2 })).status).toBe(400);
  });

  it('isn’t counted as a visit: it reloads itself every day', async () => {
    await page('/d/aurora?kiosk');
    await page('/d/aurora?kiosk');
    await page('/d/aurora');
    const views = await call(`/api/decks/${deck.id}/views`, { cookie: ana.cookie });
    const days = (views.body as { days: { day: string; views: number }[] }).days;
    expect(days.find((d) => d.day === '2026-12-05')?.views).toBe(1);
  });

  it('shows the owner no notice on a private deck, and strangers nothing', async () => {
    await patch({ access: 'private' });
    expect((await page('/d/aurora?kiosk')).status).toBe(404);
    expect((await page('/d/aurora?kiosk', ben.cookie)).status).toBe(404);
    const own = await page('/d/aurora?kiosk', ana.cookie);
    expect(own.status).toBe(200);
    expect(own.html).toContain('dm-kiosk');
    expect(own.html).not.toContain('dm-notice');
    // A member sees it as on the deck page (M23).
    addToDeck(db, deck.id, ben.email, 'viewer');
    expect((await page('/d/aurora?kiosk', ben.cookie)).status).toBe(200);
  });

  it('asks for a password deck’s password first, then comes back to the kiosk', async () => {
    await patch({ access: 'password', password: 'snowfall' });
    const gate = await page('/d/aurora?kiosk');
    expect(gate.html).toContain('Enter the password');
    expect(gate.html).not.toContain('dm-moment');
    expect(gate.html).toContain('action="/d/aurora?kiosk"');
    const unlocked = await request('/d/aurora?kiosk', {
      method: 'POST',
      form: 'password=snowfall',
    });
    expect(unlocked.status).toBe(303);
    expect(unlocked.headers.get('location')).toBe('/d/aurora?kiosk');
    const cookie = unlocked.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    expect((await page('/d/aurora?kiosk', cookie)).html).toContain('dm-kiosk');
    expect((await call('/d/aurora/kiosk.json', { cookie })).status).toBe(200);
    expect((await call('/d/aurora/kiosk.json')).status).toBe(404);
  });

  it('closes with the deck when it is disabled, for all but its members', async () => {
    await patch({ enabled: false });
    expect((await page('/d/aurora?kiosk')).status).toBe(404);
    expect((await call('/d/aurora/kiosk.json')).status).toBe(404);
    expect((await page('/d/aurora?kiosk', ana.cookie)).status).toBe(200);
  });
});

describe('framing the kiosk', () => {
  const framable = (res: { headers: Headers }) =>
    res.headers.get('x-frame-options') === null &&
    (res.headers.get('content-security-policy') ?? '').includes('frame-ancestors *');
  const kept = (res: { headers: Headers }) =>
    res.headers.get('x-frame-options') === 'SAMEORIGIN' &&
    (res.headers.get('content-security-policy') ?? '').includes("frame-ancestors 'self'");

  it('lets other sites frame the kiosk of a deck shared by link, for visitors and members alike', async () => {
    const tv = await page('/d/aurora?kiosk');
    expect(framable(tv)).toBe(true);
    expect(tv.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(framable(await page('/d/aurora?kiosk', ana.cookie))).toBe(true);
    // The deck page itself, with its buttons, stays home.
    expect(kept(await page('/d/aurora'))).toBe(true);
    expect(kept(await page('/d/aurora', ana.cookie))).toBe(true);
  });

  it('keeps a private, password or disabled deck’s kiosk home, the owner’s included', async () => {
    await patch({ access: 'private' });
    expect(kept(await page('/d/aurora?kiosk', ana.cookie))).toBe(true);
    await patch({ access: 'password', password: 'snowfall' });
    expect(kept(await page('/d/aurora?kiosk'))).toBe(true);
    expect(kept(await page('/d/aurora?kiosk', ana.cookie))).toBe(true);
    await patch({ access: 'link', enabled: false });
    expect(kept(await page('/d/aurora?kiosk', ana.cookie))).toBe(true);
  });
});

describe('the kiosk’s version', () => {
  const version = async (cookie?: string) => {
    const res = await call('/d/aurora/kiosk.json', cookie ? { cookie } : {});
    return { status: res.status, version: (res.body as { version?: string }).version };
  };

  it('matches the page, changes with the deck, and is never cached', async () => {
    const tv = await page('/d/aurora?kiosk');
    const drawn = /data-kiosk-version="([0-9a-f]+)"/.exec(tv.html)?.[1];
    const first = await version();
    expect(first.status).toBe(200);
    expect(first.version).toBe(drawn);
    expect(await version()).toEqual(first);
    const res = await request('/d/aurora/kiosk.json');
    expect(res.headers.get('cache-control')).toBe('no-store');

    await call(`/api/decks/${deck.id}/events/${deck.events[0]?.id ?? ''}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { headline: 'Aurora, at last' },
    });
    const changed = await version();
    expect(changed.version).not.toBe(first.version);
    await patch({ kioskSeconds: 15 });
    expect((await version()).version).not.toBe(changed.version);
  });

  it('doesn’t change for a moment visitors can’t see', async () => {
    const hidden = (
      await call(`/api/decks/${deck.id}/events`, {
        method: 'POST',
        cookie: ana.cookie,
        json: {
          localDateTime: '2027-03-01T12:00',
          timeZone: 'Europe/Oslo',
          headline: 'Not yet',
          visible: false,
        },
      })
    ).body as { id: string };
    const before = await version();
    await call(`/api/decks/${deck.id}/events/${hidden.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { headline: 'Still not yet' },
    });
    expect(await version()).toEqual(before);
  });

  it('answers 404 once the deck closes to this screen, as for a missing deck', async () => {
    expect((await version()).status).toBe(200);
    expect((await call('/d/nowhere/kiosk.json')).status).toBe(404);
    await patch({ access: 'private' });
    expect((await version()).status).toBe(404);
    expect((await version(ana.cookie)).status).toBe(200);
  });
});

describe('the pace in an export', () => {
  const importAs = (who: Who, body: Uint8Array) =>
    app.request('/api/decks/import', {
      method: 'POST',
      headers: { origin: BASE.origin, cookie: who.cookie, 'content-type': 'application/zip' },
      body: body as Uint8Array<ArrayBuffer>,
    });

  it('travels with the deck (version 6); a file from before it imports at a minute', async () => {
    await patch({ kioskSeconds: 15 });
    const res = await request(`/api/decks/${deck.id}/export`, { cookie: ana.cookie });
    const archive = new Uint8Array(await res.arrayBuffer());
    const json = new TextDecoder().decode((await unzip(archive)).get('deck.json'));
    const doc = JSON.parse(json) as { version: number; deck: { kioskSeconds?: number } };
    expect(doc.version).toBeGreaterThanOrEqual(6);
    expect(doc.deck.kioskSeconds).toBe(15);

    const copy = await importAs(ben, archive);
    expect(copy.status).toBe(201);
    expect(((await copy.json()) as Deck).kioskSeconds).toBe(15);

    const { kioskSeconds, ...older } = doc.deck;
    void kioskSeconds;
    const v5 = JSON.stringify({ ...doc, version: 5, deck: older });
    const old = await importAs(
      ben,
      zip([{ name: 'deck.json', data: new TextEncoder().encode(v5) }]),
    );
    expect(old.status).toBe(201);
    expect(((await old.json()) as Deck).kioskSeconds).toBe(60);
  });
});

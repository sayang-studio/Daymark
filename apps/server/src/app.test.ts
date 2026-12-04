import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Deck, DeckEvent } from '@daymark/core';
import { openDatabase, type Db, type User } from '@daymark/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, ensureOwner, loadSecret, type Auth } from './auth';
import type { Mode } from './config';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let admin: Who;
let ana: Who;
let ben: Who;

function start(mode: Mode) {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode, rateLimit: false });
  app = createApp({ db, auth, baseUrl: BASE, mode });
}

function sessionCookie(res: Response): string {
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .find((c) => c.startsWith('daymark.session_token='));
  if (!cookie) throw new Error(`No session cookie (status ${String(res.status)})`);
  return cookie;
}

async function post(path: string, json: unknown, cookie?: string) {
  return app.request(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: BASE.origin,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(json),
  });
}

async function signUp(email: string, name: string): Promise<Who> {
  const res = await post('/api/auth/sign-up/email', { email, name, password: PASSWORD });
  if (res.status !== 200) throw new Error(`Sign-up failed: ${String(res.status)}`);
  const cookie = sessionCookie(res);
  const me = (await (await app.request('/api/me', { headers: { cookie } })).json()) as User;
  return { ...me, cookie };
}

beforeEach(async () => {
  start('multi-user');
  admin = await signUp('cy@example.com', 'Cy');
  await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
  await call(admin, 'PATCH', '/api/settings', { registration: 'closed' });
});
afterEach(() => close());

async function call(as: Who | null, method: string, path: string, json?: unknown) {
  const headers: Record<string, string> = { origin: BASE.origin };
  if (as) headers.cookie = as.cookie;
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
      headers: { cookie: ana.cookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'name=Winter',
    });
    expect(res.status).toBe(415);
    const broken = await app.request('/api/decks', {
      method: 'POST',
      headers: { cookie: ana.cookie, 'content-type': 'application/json' },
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

describe('accounts', () => {
  it('makes the first account the admin, later ones plain users', () => {
    expect(admin.role).toBe('admin');
    expect(ana.role).toBe('user');
  });

  it('tells the sign-in screen whether sign-up is for setup, open or closed', async () => {
    expect((await call(null, 'GET', '/api/instance')).body).toEqual({
      mode: 'multi-user',
      signUp: 'closed',
    });
    close();
    start('multi-user');
    expect((await call(null, 'GET', '/api/instance')).body).toMatchObject({ signUp: 'setup' });
  });

  it('refuses sign-up while registration is closed', async () => {
    const res = await post('/api/auth/sign-up/email', {
      email: 'dee@example.com',
      name: 'Dee',
      password: PASSWORD,
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'registration-closed' });
  });

  it('signs in with the password, refuses a wrong one, and signs out', async () => {
    const wrong = await post('/api/auth/sign-in/email', {
      email: 'ana@example.com',
      password: 'not the password',
    });
    expect(wrong.status).toBe(401);
    const res = await post('/api/auth/sign-in/email', {
      email: 'ANA@example.com',
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    const cookie = sessionCookie(res);
    expect((await call({ ...ana, cookie }, 'GET', '/api/me')).body).toMatchObject({
      email: 'ana@example.com',
    });
    await post('/api/auth/sign-out', {}, cookie);
    expect((await call({ ...ana, cookie }, 'GET', '/api/me')).status).toBe(401);
  });

  it('refuses changes sent from another site', async () => {
    const res = await app.request('/api/decks', {
      method: 'POST',
      headers: {
        cookie: ana.cookie,
        'content-type': 'application/json',
        origin: 'https://evil.example.com',
      },
      body: JSON.stringify({ name: 'Mine' }),
    });
    expect(res.status).toBe(403);
    expect((await call(ana, 'GET', '/api/decks')).body).toEqual([]);
  });

  it('lets admins, and only admins, manage users', async () => {
    const list = await call(admin, 'GET', '/api/auth/admin/list-users');
    expect(list.status).toBe(200);
    expect((list.body as { total: number }).total).toBe(3);
    expect((await call(ana, 'GET', '/api/auth/admin/list-users')).status).toBe(403);
  });

  it('never lets an admin impersonate an owner', async () => {
    const res = await call(admin, 'POST', '/api/auth/admin/impersonate-user', { userId: ana.id });
    expect(res.status).toBe(404);
  });

  it('keeps at least one admin', async () => {
    for (const [endpoint, body] of [
      ['set-role', { userId: admin.id, role: 'user' }],
      ['ban-user', { userId: admin.id }],
      ['remove-user', { userId: admin.id }],
      ['update-user', { userId: admin.id, data: { role: 'user' } }],
    ] as const) {
      const res = await call(admin, 'POST', `/api/auth/admin/${endpoint}`, body);
      expect({ endpoint, status: res.status }).toEqual({ endpoint, status: 409 });
    }
    expect((await call(admin, 'GET', '/api/me')).body).toMatchObject({ role: 'admin' });
    const promoted = await call(admin, 'POST', '/api/auth/admin/set-role', {
      userId: ana.id,
      role: 'admin',
    });
    expect(promoted.status).toBe(200);
    const demoted = await call(admin, 'POST', '/api/auth/admin/set-role', {
      userId: admin.id,
      role: 'user',
    });
    expect(demoted.status).toBe(200);
  });

  it('makes only one admin when the first sign-ups arrive together', async () => {
    close();
    start('multi-user');
    const results = await Promise.all(
      ['a', 'b', 'c'].map((n) =>
        post('/api/auth/sign-up/email', {
          email: `${n}@example.com`,
          name: n,
          password: PASSWORD,
        }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 403, 403]);
  });
});

describe('sign-in rate limits', () => {
  it('count the connection’s address, not one the caller sends', async () => {
    close();
    ({ db, close } = openDatabase({ path: ':memory:' }));
    auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user' });
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', clientIp: () => '192.0.2.1' });
    await signUp('cy@example.com', 'Cy');
    const tries = [];
    for (let i = 0; i < 6; i++) {
      const res = await app.request('/api/auth/sign-in/email', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE.origin,
          'x-forwarded-for': `198.51.100.${String(i)}`,
        },
        body: JSON.stringify({ email: 'cy@example.com', password: 'wrong password' }),
      });
      tries.push(res.status);
    }
    expect(tries).toContain(429);
  });
});

describe('single-owner mode', () => {
  it('creates the owner from the environment once, and never allows sign-up', async () => {
    close();
    start('single-owner');
    const owner = { email: 'owner@example.com', password: PASSWORD, name: 'Owner' };
    expect(await ensureOwner(auth, db, owner)).toBe(true);
    expect(await ensureOwner(auth, db, owner)).toBe(false);
    expect((await call(null, 'GET', '/api/instance')).body).toEqual({
      mode: 'single-owner',
      signUp: 'closed',
    });
    const res = await post('/api/auth/sign-in/email', {
      email: owner.email,
      password: PASSWORD,
    });
    const cookie = sessionCookie(res);
    expect((await app.request('/api/me', { headers: { cookie } })).status).toBe(200);
    expect(
      (
        await post('/api/auth/sign-up/email', {
          email: 'dee@example.com',
          name: 'Dee',
          password: PASSWORD,
        })
      ).status,
    ).toBe(403);
  });

  it('lets the first account set itself up when no owner is configured', async () => {
    close();
    start('single-owner');
    const owner = await signUp('owner@example.com', 'Owner');
    expect(owner.role).toBe('admin');
    expect((await call(null, 'GET', '/api/instance')).body).toMatchObject({ signUp: 'closed' });
  });
});

describe('loadSecret', () => {
  it('prefers the environment, otherwise makes one and keeps it private', () => {
    const dir = mkdtempSync(join(tmpdir(), 'daymark-secret-'));
    try {
      expect(loadSecret(dir, SECRET)).toBe(SECRET);
      const made = loadSecret(dir, undefined);
      expect(made.length).toBeGreaterThanOrEqual(32);
      expect(loadSecret(dir, undefined)).toBe(made);
      expect(statSync(join(dir, 'secret')).mode & 0o777).toBe(0o600);
      writeFileSync(join(dir, 'secret'), '\n');
      expect(() => loadSecret(dir, undefined)).toThrow(/no usable secret/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('public deck pages', () => {
  async function page(as: Who | null, ref: string) {
    const res = await app.request(`/d/${ref}`, { headers: as ? { cookie: as.cookie } : {} });
    return { status: res.status, html: await res.text(), headers: res.headers };
  }

  async function deckWith(patch: Record<string, unknown>) {
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Winter <3' })).body as Deck;
    await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
      ...event,
      images: [{ source: { kind: 'url', url: 'https://images.example.com/snow.jpg' } }],
    });
    await call(ana, 'PATCH', `/api/decks/${deck.id}`, patch);
    return deck;
  }

  it('shows a deck shared by link to anyone, by short link or id', async () => {
    const deck = await deckWith({ access: 'link', slug: 'winter' });
    for (const ref of ['winter', deck.id]) {
      const res = await page(null, ref);
      expect(res.status).toBe(200);
      expect(res.html).toContain('<h1 class="dm-name">Winter &lt;3</h1>');
      expect(res.html).toContain('Counting down to midnight, together');
      expect(res.html).toContain(
        '<meta property="og:image" content="https://images.example.com/snow.jpg">',
      );
      expect(res.html).toContain('<script type="module" src="/assets/deck.js">');
      expect(res.html).not.toContain('class="dm-notice"');
    }
    const res = await page(null, 'winter');
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('hides private and disabled decks from visitors exactly like missing ones', async () => {
    const hidden = await deckWith({ slug: 'secret' });
    const disabled = await deckWith({ access: 'link', slug: 'off', enabled: false });
    const missing = await page(null, 'nothing-here');
    expect(missing.status).toBe(404);
    for (const ref of ['secret', hidden.id, 'off', disabled.id]) {
      const res = await page(null, ref);
      expect(res.status).toBe(404);
      expect(res.html).toBe(missing.html);
      expect((await page(ben, ref)).status).toBe(404);
    }
  });

  it('always shows the owner their own deck, saying who else can see it', async () => {
    const deck = await deckWith({ enabled: false });
    const res = await page(ana, deck.id);
    expect(res.status).toBe(200);
    expect(res.html).toContain('Only you can see this deck: it is disabled.');
    const pw = await deckWith({ access: 'password' });
    expect((await page(ana, pw.id)).html).toContain('until password sharing arrives');
    expect((await page(null, pw.id)).status).toBe(404);
  });
});

describe('the management app', () => {
  it('serves its page for every /app address and sends / there', async () => {
    close();
    ({ db, close } = openDatabase({ path: ':memory:' }));
    auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user', rateLimit: false });
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', adminIndex: '<p>admin</p>' });
    for (const path of ['/app', '/app/', '/app/decks/x']) {
      const res = await app.request(path);
      expect({ path, status: res.status, text: await res.text() }).toEqual({
        path,
        status: 200,
        text: '<p>admin</p>',
      });
    }
    expect((await app.request('/app/assets/index-old.js')).status).toBe(404);
    const root = await app.request('/');
    expect(root.status).toBe(302);
    expect(root.headers.get('location')).toBe('/app');
  });
});

describe('single-owner sign-in', () => {
  it('needs only the password, and only in single-owner mode', async () => {
    expect((await post('/api/owner/sign-in', { password: PASSWORD })).status).toBe(404);
    close();
    start('single-owner');
    await ensureOwner(auth, db, { email: 'owner@example.com', password: PASSWORD, name: 'Owner' });
    expect((await post('/api/owner/sign-in', { password: 'wrong password' })).status).toBe(401);
    const res = await post('/api/owner/sign-in', { password: PASSWORD, rememberMe: false });
    expect(res.status).toBe(200);
    const cookie = sessionCookie(res);
    expect((await app.request('/api/me', { headers: { cookie } })).status).toBe(200);
  });
});

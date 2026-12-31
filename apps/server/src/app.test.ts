// Tests for the app's routes: health, view counts, the update notice and the rest.
import { scryptSync } from 'node:crypto';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DEFAULT_SETTINGS,
  resolveTheme,
  unzip,
  zip,
  type Deck,
  type DeckEvent,
} from '@daymark/core';
import { fontStack } from '@daymark/core/fonts';
import { findDeckByRef, type Db, type User } from '@daymark/db';
import { hashPassword as betterAuthHash } from 'better-auth/crypto';
import { sql } from 'drizzle-orm';
import { openDatabase } from '@daymark/db/sqlite';
import {
  folderStore,
  type CardRenderer,
  type CardSpec,
  type IconRenderer,
  type ObjectStore,
} from '@daymark/storage';
import { prepareImage } from '@daymark/storage/sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { backups, type BackupRecord } from './backup-api';
import type { PlayStore } from './play';
import { tokenMayReach } from './tokens';
import { checkRefunds } from './unlock-api';
import { createApp } from './app';
import { SESSION_IDLE_SECONDS, createAuth, ensureOwner, loadSecret, type Auth } from './auth';
import { joining } from './test-accounts';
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
  const via = await joining(auth, db, email, name, PASSWORD);
  const res = await post(via.path, via.json);
  if (res.status !== 200) throw new Error(`Sign-up failed: ${String(res.status)}`);
  const cookie = sessionCookie(res);
  const me = (await (await app.request('/api/me', { headers: { cookie } })).json()) as User;
  return { ...me, cookie };
}

beforeEach(async () => {
  start('multi-user');
  admin = await signUp('cy@example.com', 'Cy');
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
});

/** Open sign-up needs mail (M35): the same app, with a mailer that keeps what it is given. */
function withMail() {
  app = createApp({
    db,
    auth,
    baseUrl: BASE,
    mode: 'multi-user',
    mailer: { send: () => Promise.resolve() },
  });
}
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
  it('answers without signing in, and reports the database and storage', async () => {
    expect(await call(null, 'GET', '/api/health')).toMatchObject({
      status: 200,
      body: { status: 'ok', database: 'ok', storage: 'none' },
    });
  });

  it('is degraded when storage fails, and down when the database does', async () => {
    const failing = {
      get: () => Promise.reject(new Error('refused')),
    } as unknown as ObjectStore;
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', store: failing });
    expect(await call(null, 'GET', '/api/health')).toMatchObject({
      status: 200,
      body: { status: 'degraded', database: 'ok', storage: 'error' },
    });
    const dir = mkdtempSync(join(tmpdir(), 'daymark-health-'));
    app = createApp({
      db,
      auth,
      baseUrl: BASE,
      mode: 'multi-user',
      store: folderStore(dir),
    });
    expect((await call(null, 'GET', '/api/health')).body).toMatchObject({ storage: 'ok' });
    close();
    expect(await call(null, 'GET', '/api/health')).toMatchObject({
      status: 503,
      body: { status: 'error', database: 'error' },
    });
    rmSync(dir, { recursive: true, force: true });
    // afterEach closes again; give it a database to close.
    ({ close } = openDatabase({ path: ':memory:' }));
  });
});

describe('view counts', () => {
  const BROWSER =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1';
  const visit = (path: string, headers: Record<string, string> = {}) =>
    app.request(path, { headers: { 'user-agent': BROWSER, ...headers } });

  it('counts visitors per day, but not the owner, link previews or the password gate', async () => {
    let t = Date.parse('2027-01-05T12:00:00Z');
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', now: () => t });
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Winter' })).body as Deck;
    await call(ana, 'PATCH', `/api/decks/${deck.id}`, { access: 'link' });
    const locked = (await call(ana, 'POST', '/api/decks', { name: 'Locked' })).body as Deck;
    await call(ana, 'PATCH', `/api/decks/${locked.id}`, {
      access: 'password',
      password: 'snowfall',
    });

    expect((await visit(`/d/${deck.id}`)).status).toBe(200);
    expect((await visit(`/d/${deck.id}`)).status).toBe(200);
    await visit(`/d/${deck.id}`, { cookie: ana.cookie });
    await visit(`/d/${deck.id}`, { 'user-agent': 'Slackbot-LinkExpanding 1.0' });
    await visit(`/d/${locked.id}`);
    // A moment's own link (M15) is a visit to its deck; the owner's and a missing moment aren't.
    const moment = (
      await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
        localDateTime: '2027-02-01T09:00',
        timeZone: 'Europe/Oslo',
        headline: 'Ski week',
      })
    ).body as { id: string };
    expect((await visit(`/d/${deck.id}/${moment.id}?alone`)).status).toBe(200);
    await visit(`/d/${deck.id}/${moment.id}`, { cookie: ana.cookie });
    expect((await visit(`/d/${deck.id}/no-such-moment`)).status).toBe(404);
    await app.request(`/d/${deck.id}`, { method: 'HEAD', headers: { 'user-agent': BROWSER } });
    // The offline worker keeping a page the visitor already opened (M19).
    await visit(`/d/${deck.id}`, { 'x-daymark-save': '1' });
    t += 86_400_000;
    await visit(`/d/${deck.id}`);

    const totals = await call(ana, 'GET', '/api/views');
    expect(totals.body).toEqual({
      from: '2026-12-08',
      to: '2027-01-06',
      decks: { [deck.id]: 4 },
    });
    const days = (await call(ana, 'GET', `/api/decks/${deck.id}/views`)).body as {
      days: { day: string; views: number }[];
    };
    expect(days.days).toHaveLength(30);
    expect(days.days.slice(-2)).toEqual([
      { day: '2027-01-05', views: 3 },
      { day: '2027-01-06', views: 1 },
    ]);
  });

  it('shows another user nothing about someone else’s deck, admins included', async () => {
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Winter' })).body as Deck;
    await call(ana, 'PATCH', `/api/decks/${deck.id}`, { access: 'link' });
    await visit(`/d/${deck.id}`);
    expect((await call(ben, 'GET', '/api/views')).body).toMatchObject({ decks: {} });
    expect((await call(admin, 'GET', '/api/views')).body).toMatchObject({ decks: {} });
    expect((await call(ben, 'GET', `/api/decks/${deck.id}/views`)).status).toBe(404);
    expect((await call(admin, 'GET', `/api/decks/${deck.id}/views`)).status).toBe(404);
    expect((await call(null, 'GET', `/api/decks/${deck.id}/views`)).status).toBe(401);
  });
});

describe('the update notice', () => {
  it('is for admins only and asks nothing until an admin turns it on', async () => {
    const asked: boolean[] = [];
    app = createApp({
      db,
      auth,
      baseUrl: BASE,
      mode: 'multi-user',
      updateStatus: (enabled) => {
        asked.push(enabled);
        return Promise.resolve({
          enabled,
          current: 'v1.0.0',
          latest: enabled ? 'v1.1.0' : null,
          newer: enabled,
          checkedAt: null,
          url: 'https://example.com/tags',
        });
      },
    });
    expect((await call(ana, 'GET', '/api/admin/update')).status).toBe(404);
    expect((await call(admin, 'GET', '/api/admin/update')).body).toMatchObject({
      enabled: false,
      latest: null,
    });
    expect((await call(ana, 'PATCH', '/api/settings', { updateCheck: true })).status).toBe(403);
    await call(admin, 'PATCH', '/api/settings', { updateCheck: true });
    expect((await call(admin, 'GET', '/api/admin/update')).body).toMatchObject({
      enabled: true,
      latest: 'v1.1.0',
      newer: true,
    });
    expect(asked).toEqual([false, true]);
  });
});

describe('the one-time unlock (M52)', () => {
  /** A fake Google Play: tokens named `paid-…` are paid orders, `wait` is pending. */
  const play: PlayStore = {
    product: 'unlock',
    listing: 'https://play.google.com/store/apps/details?id=com.example.daymark',
    verify: (token) =>
      Promise.resolve(
        token.startsWith('paid-')
          ? { ok: true as const, orderId: `GPA.${token}` }
          : {
              ok: false as const,
              reason: token === 'wait' ? ('pending' as const) : ('unknown' as const),
            },
      ),
    voided: () => Promise.resolve(['GPA.paid-1']),
  };
  const sell = () =>
    call(admin, 'PATCH', '/api/settings', {
      unlock: { on: true, storageMb: 1024 },
      quotas: { storageMb: 30, decks: null, photos: null, videos: null },
    });

  it('leads to the Android app from the landing page only where the app sells the unlock', async () => {
    const link = 'href="https://play.google.com/store/apps/details?id=com.example.daymark"';
    expect(await (await app.request('/')).text()).not.toContain('Google Play');
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', play });
    expect(await (await app.request('/')).text()).toContain(link);
  });

  it('changes nothing until an admin turns it on, and keeps inviting free for those who did', async () => {
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', play });
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Harbour days' })).body as Deck;
    expect(
      (
        await call(ana, 'POST', `/api/decks/${deck.id}/members`, {
          email: 'ben@example.com',
          role: 'editor',
        })
      ).status,
    ).toBe(201);
    expect((await call(ana, 'GET', '/api/account/unlock')).body).toMatchObject({
      on: false,
      unlocked: null,
      playProduct: null,
    });
    await sell();
    expect((await call(ana, 'GET', '/api/account/unlock')).body).toMatchObject({
      on: true,
      unlocked: 'kept',
    });
    // Ben never invited anyone: looking is free, editing needs the unlock.
    const his = (await call(ben, 'POST', '/api/decks', { name: 'Ben’s' })).body as Deck;
    expect(
      (await call(ben, 'POST', `/api/decks/${his.id}/invites`, { role: 'viewer' })).status,
    ).toBe(201);
    const refused = await call(ben, 'POST', `/api/decks/${his.id}/invites`, { role: 'editor' });
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: 'unlock' });
    expect(
      (
        await call(ben, 'POST', `/api/decks/${his.id}/members`, {
          email: 'ana@example.com',
          role: 'owner',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          admin,
          'POST',
          `/api/decks/${((await call(admin, 'POST', '/api/decks', { name: 'Cy’s' })).body as Deck).id}/invites`,
          { role: 'editor' },
        )
      ).status,
    ).toBe(201);
  });

  it('says on the privacy page what Google’s payment library sends, only where the unlock is sold', async () => {
    const privacy = async () => (await app.request('/privacy')).text();
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', play });
    expect(await privacy()).toContain('what you make goes only to the Daymark you chose');
    expect(await privacy()).not.toContain('Google figures');
    await sell();
    expect(await privacy()).toContain('also sends Google figures about how it runs');
  });

  it('unlocks with a purchase Google Play confirms, once, and locks again on a refund', async () => {
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', play });
    await sell();
    expect((await call(ben, 'GET', '/api/account/usage')).body).toMatchObject({
      quotas: { storageMb: 30 },
    });
    expect(
      (await call(ben, 'POST', '/api/account/unlock/play', { purchaseToken: 'nope' })).status,
    ).toBe(402);
    expect(
      (await call(ben, 'POST', '/api/account/unlock/play', { purchaseToken: 'wait' })).body,
    ).toMatchObject({ code: 'pending' });
    expect(
      (await call(ben, 'POST', '/api/account/unlock/play', { purchaseToken: 'paid-1' })).body,
    ).toMatchObject({ unlocked: 'paid', playProduct: 'unlock' });
    expect((await call(ben, 'GET', '/api/account/usage')).body).toMatchObject({
      quotas: { storageMb: 1024 },
    });
    expect(
      (await call(ana, 'POST', '/api/account/unlock/play', { purchaseToken: 'paid-1' })).status,
    ).toBe(409);
    expect(await checkRefunds(db, play, Date.now())).toBe(1);
    expect((await call(ben, 'GET', '/api/account/unlock')).body).toMatchObject({ unlocked: null });
  });

  it('gives an unlocked account more decks, and takes none away on a refund', async () => {
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', play });
    await call(admin, 'PATCH', '/api/settings', {
      unlock: { on: true, storageMb: 1024, decks: 3 },
      quotas: { storageMb: 30, decks: 1, photos: null, videos: null },
    });
    const make = async () => (await call(ben, 'POST', '/api/decks', { name: 'One more' })).status;
    expect((await call(ben, 'GET', '/api/account/unlock')).body).toMatchObject({ decks: 3 });
    expect([await make(), await make()]).toEqual([201, 403]);
    await call(ben, 'POST', '/api/account/unlock/play', { purchaseToken: 'paid-1' });
    expect([await make(), await make(), await make()]).toEqual([201, 201, 403]);
    await checkRefunds(db, play, Date.now());
    expect((await call(ben, 'GET', '/api/account/usage')).body).toMatchObject({
      usage: { decks: 3 },
      quotas: { decks: 1 },
    });
    expect(await make()).toBe(403);
  });

  it('can’t be bought where it isn’t sold', async () => {
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', play });
    expect(
      (await call(ben, 'POST', '/api/account/unlock/play', { purchaseToken: 'paid-2' })).status,
    ).toBe(503);
  });

  it('is given and taken back by admins, never a bought one', async () => {
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', play });
    await sell();
    expect(
      (await call(ana, 'PUT', `/api/admin/users/${ben.id}/unlock`, { unlocked: true })).status,
    ).toBe(404);
    expect(
      (await call(admin, 'PUT', `/api/admin/users/${ben.id}/unlock`, { unlocked: true })).body,
    ).toEqual({ unlocked: 'granted' });
    expect(
      (await call(admin, 'PUT', `/api/admin/users/${ben.id}/unlock`, { unlocked: false })).body,
    ).toEqual({ unlocked: null });
    await call(ana, 'POST', '/api/account/unlock/play', { purchaseToken: 'paid-3' });
    expect(
      (await call(admin, 'PUT', `/api/admin/users/${ana.id}/unlock`, { unlocked: false })).status,
    ).toBe(409);
  });

  it('lets the Android app’s token read it and hand in a purchase, nothing more', () => {
    expect(tokenMayReach('read', 'GET', '/api/account/unlock')).toBe(true);
    expect(tokenMayReach('write', 'POST', '/api/account/unlock/play')).toBe(true);
    expect(tokenMayReach('read', 'POST', '/api/account/unlock/play')).toBe(false);
    expect(tokenMayReach('write', 'PUT', '/api/account/unlock')).toBe(false);
  });
});

describe('backups (M54)', () => {
  it('shows admins how the last went, runs one now, and goes back only with a typed word', async () => {
    // Ahead of the clock, so the admin made just now joined inside the 30 days.
    const NOW = Date.now() + 20 * 86_400_000;
    let saved: { last: BackupRecord | null; lastGood: number | null } = {
      last: null,
      lastGood: null,
    };
    const restored: number[] = [];
    let fail = false;
    app = createApp({
      db,
      auth,
      baseUrl: BASE,
      mode: 'multi-user',
      backups: backups({
        kind: 'cloudflare',
        keepDays: 30,
        restoreDays: 30,
        perform: () =>
          fail
            ? Promise.reject(new Error('bucket away'))
            : Promise.resolve({ databaseBytes: 10, photographs: 2 }),
        load: () => Promise.resolve(saved),
        save: (state) => {
          saved = state;
          return Promise.resolve();
        },
        restore: (at) => {
          restored.push(at);
          return Promise.resolve();
        },
        undo: () => Promise.resolve(restored.length > 0),
        lastRestore: () => Promise.resolve(null),
        now: () => NOW,
      }),
    });
    expect(await (await app.request('/privacy')).text()).toContain('for up to 30 days');
    expect((await call(ana, 'GET', '/api/admin/backups')).status).toBe(404);
    expect((await call(ana, 'POST', '/api/admin/backups')).status).toBe(404);
    expect((await call(admin, 'GET', '/api/admin/backups')).body).toMatchObject({
      kind: 'cloudflare',
      last: null,
      restoreDays: 30,
    });
    expect((await call(admin, 'POST', '/api/admin/backups')).body).toMatchObject({
      at: NOW,
      ok: true,
      photographs: 2,
    });
    fail = true;
    const failed = await call(admin, 'POST', '/api/admin/backups');
    expect(failed.status).toBe(500);
    expect((await call(admin, 'GET', '/api/admin/backups')).body).toMatchObject({
      last: { ok: false, error: 'bucket away' },
      lastGood: NOW,
    });
    const at = '2027-01-09T12:00:00Z';
    expect(
      (await call(ana, 'POST', '/api/admin/backups/restore', { at, confirm: 'restore' })).status,
    ).toBe(404);
    expect(
      (await call(admin, 'POST', '/api/admin/backups/restore', { at, confirm: 'yes' })).status,
    ).toBe(400);
    expect(
      (
        await call(admin, 'POST', '/api/admin/backups/restore', {
          at: new Date(NOW - 40 * 86_400_000).toISOString(),
          confirm: 'restore',
        })
      ).status,
    ).toBe(400);
    // Before the admin's own account was made, they couldn't sign in afterwards.
    const joined = await call(admin, 'POST', '/api/admin/backups/restore', {
      at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      confirm: 'restore',
    });
    expect(joined.status).toBe(400);
    expect(restored).toEqual([]);
    expect(
      (await call(admin, 'POST', '/api/admin/backups/restore', { at, confirm: 'restore' })).status,
    ).toBe(202);
    expect(restored).toEqual([Date.parse(at)]);
    expect((await call(admin, 'POST', '/api/admin/backups/undo', { confirm: 'yes' })).status).toBe(
      400,
    );
    expect(
      (await call(ana, 'POST', '/api/admin/backups/undo', { confirm: 'restore' })).status,
    ).toBe(404);
    expect(
      (await call(admin, 'POST', '/api/admin/backups/undo', { confirm: 'restore' })).status,
    ).toBe(202);
  });

  it('says there are none when the server makes none', async () => {
    expect((await call(admin, 'GET', '/api/admin/backups')).body).toMatchObject({ kind: 'none' });
    expect(await (await app.request('/privacy')).text()).not.toContain('backup every night');
    expect((await call(admin, 'POST', '/api/admin/backups')).status).toBe(409);
    expect(
      (
        await call(admin, 'POST', '/api/admin/backups/restore', {
          at: '2027-01-09T12:00:00Z',
          confirm: 'restore',
        })
      ).status,
    ).toBe(409);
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

  it('makes a deck from a template in one request, with its look and moments', async () => {
    const res = await call(ana, 'POST', '/api/decks', {
      name: 'A week in Lisbon',
      theme: { preset: 'summer' },
      events: [
        { ...event, headline: 'Wheels up', route: { from: 'Home', to: 'Lisbon' } },
        { ...event, headline: 'Home again', repeat: { every: 'year' } },
      ],
    });
    expect(res.status).toBe(201);
    const deck = res.body as Deck;
    expect(deck.theme).toEqual({ preset: 'summer' });
    expect(deck.events.map((e) => e.headline)).toEqual(['Wheels up', 'Home again']);
    expect(deck.events[1]).toMatchObject({ visible: true, repeat: { every: 'year' } });
    expect((await call(ana, 'GET', `/api/decks/${deck.id}`)).body).toEqual(deck);
  });

  it('makes no deck when one of a new deck’s images isn’t the owner’s', async () => {
    const res = await call(ana, 'POST', '/api/decks', {
      name: 'Borrowed',
      events: [
        { ...event, images: [{ source: { kind: 'upload', key: 'uploads/someone/x.jpg' } }] },
      ],
    });
    expect(res.status).toBe(400);
    expect((await call(ana, 'GET', '/api/decks')).body).toEqual([]);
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
    expect(taken).toMatchObject({
      status: 409,
      body: {
        code: 'slug-taken',
        error: 'Another deck uses this short link. “winter-2” is free.',
      },
    });
    await call(ana, 'PATCH', `/api/decks/${mine.id}`, { slug: 'winter-2' });
    const long = 'w'.repeat(48);
    const third = (await call(ana, 'POST', '/api/decks', { name: 'Third' })).body as Deck;
    await call(ana, 'PATCH', `/api/decks/${third.id}`, { slug: long });
    const cut = await call(ben, 'PATCH', `/api/decks/${theirs.id}`, { slug: long });
    expect(cut.body).toMatchObject({
      error: `Another deck uses this short link. “${'w'.repeat(46)}-2” is free.`,
    });
  });

  it('lets everyone read settings and only admins change them', async () => {
    expect((await call(ana, 'GET', '/api/settings')).body).toMatchObject({
      registration: 'closed',
    });
    expect((await call(ana, 'PATCH', '/api/settings', { registration: 'open' })).status).toBe(403);
    // Joining on one's own needs a confirmed address, so mail (M35).
    const refused = await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    expect(refused).toMatchObject({ status: 400, body: { code: 'needs-mail' } });
    const domains = await call(admin, 'PATCH', '/api/settings', {
      signUpDomains: ['Example.com'],
    });
    expect(domains.body).toMatchObject({ registration: 'closed', signUpDomains: ['example.com'] });
    withMail();
    const changed = await call(admin, 'PATCH', '/api/settings', { registration: 'approval' });
    expect(changed.body).toMatchObject({ registration: 'approval' });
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
      baseUrl: 'http://localhost:3000',
      mail: false,
      providers: [],
      magicLink: false,
      signUpDomains: false,
      photos: [],
      video: false,
      mcp: false,
      guestBooks: false,
      guestPhotos: false,
      appSignIn: true,
      appLinks: false,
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

  it('signs in with a password Better Auth hashed, and hashes it again at today’s cost (M46)', async () => {
    const legacy = await betterAuthHash(PASSWORD);
    db.run(sql`update accounts set password = ${legacy} where password is not null`);
    const passwords = () =>
      db.all<{ password: string }>(sql`select password from accounts where password is not null`);
    expect(
      (await post('/api/auth/sign-in/email', { email: 'ana@example.com', password: PASSWORD }))
        .status,
    ).toBe(200);
    const [ana] = passwords();
    // Sessions end after three days unused (M46).
    const [session] = db.all<{ expires_at: number }>(
      sql`select expires_at from sessions order by created_at desc limit 1`,
    );
    expect((session?.expires_at ?? 0) - Date.now()).toBeGreaterThan(
      SESSION_IDLE_SECONDS * 1000 - 60_000,
    );
    expect((session?.expires_at ?? 0) - Date.now()).toBeLessThanOrEqual(
      SESSION_IDLE_SECONDS * 1000,
    );
    expect(ana?.password.split('$').slice(0, 2)).toEqual(['scrypt', '32768.8.3']);
    // And the new hash signs in too; a wrong password still doesn't.
    expect(
      (await post('/api/auth/sign-in/email', { email: 'ana@example.com', password: PASSWORD }))
        .status,
    ).toBe(200);
    expect(
      (await post('/api/auth/sign-in/email', { email: 'ana@example.com', password: 'wrong one!!' }))
        .status,
    ).toBe(401);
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

  it('keeps Better Auth’s own admin endpoints closed, for admins too', async () => {
    for (const [as, endpoint] of [
      [admin, 'list-users'],
      [ana, 'list-users'],
      [admin, 'impersonate-user'],
      [admin, 'remove-user'],
      [admin, 'set-role'],
    ] as const) {
      const method = endpoint === 'list-users' ? 'GET' : 'POST';
      const res = await call(
        as,
        method,
        `/api/auth/admin/${endpoint}`,
        method === 'POST' ? { userId: ana.id, role: 'admin' } : undefined,
      );
      expect({ endpoint, status: res.status }).toEqual({ endpoint, status: 404 });
    }
    expect((await call(ana, 'GET', '/api/me')).body).toMatchObject({ role: 'user' });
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
      baseUrl: 'http://localhost:3000',
      mail: false,
      providers: [],
      magicLink: false,
      signUpDomains: false,
      photos: [],
      video: false,
      mcp: false,
      guestBooks: false,
      guestPhotos: false,
      appSignIn: true,
      appLinks: false,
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

  it('renders the deck’s theme, a moment’s own over it, and loads only their fonts', async () => {
    const deck = await deckWith({ access: 'link', theme: { preset: 'winter' } });
    let res = await page(null, deck.id);
    expect(res.html).toContain('<link rel="stylesheet" href="/fonts/fonts.css">');
    expect(res.html).toContain('<link rel="stylesheet" href="/fonts/playfair-display.css">');
    expect(res.html).toContain('<link rel="stylesheet" href="/fonts/montserrat.css">');
    expect(res.html).not.toContain('/fonts/baloo-2.css');
    expect(res.html).toMatch(/class="dm-moment[^"]*"[^>]*--dm-accent:#e46a6a/);

    const full = (await call(ana, 'GET', `/api/decks/${deck.id}`)).body as Deck;
    const moment = full.events[0];
    await call(ana, 'PATCH', `/api/decks/${deck.id}/events/${moment?.id ?? ''}`, {
      theme: { preset: 'party' },
    });
    res = await page(null, deck.id);
    expect(res.html).toContain('<link rel="stylesheet" href="/fonts/baloo-2.css">');
    expect(res.html).not.toContain('/fonts/playfair-display.css');
    expect(res.html).toMatch(/class="dm-moment[^"]*"[^>]*--dm-accent:#ffd23f/);
  });

  it('counts a yearly moment from the past to its next time, with its years', async () => {
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Birthdays' })).body as Deck;
    const created = await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
      ...event,
      localDateTime: '2000-06-14T00:00',
      headline: 'Ana turns {years}',
      repeat: { every: 'year', startYear: 1990 },
    });
    expect(created.status).toBe(201);
    expect((created.body as { repeat: unknown }).repeat).toEqual({
      every: 'year',
      startYear: 1990,
    });
    const bad = await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
      ...event,
      repeat: { every: 'month', startYear: 1990 },
    });
    expect(bad.status).toBe(400);
    // A start year after the moment's own is refused from any writer (M46), on its own or with
    // a new date; one no later than the date is fine.
    const later = await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
      ...event,
      localDateTime: '2000-06-14T00:00',
      repeat: { every: 'year', startYear: 2001 },
    });
    expect(later.status).toBe(400);
    const id = (created.body as { id: string }).id;
    const patchMoment = (patch: unknown) =>
      call(ana, 'PATCH', `/api/decks/${deck.id}/events/${id}`, patch);
    expect((await patchMoment({ repeat: { every: 'year', startYear: 2005 } })).status).toBe(400);
    expect((await patchMoment({ localDateTime: '1985-06-14T00:00' })).status).toBe(400);
    expect(
      (
        await call(ana, 'POST', '/api/decks', {
          name: 'Too late',
          events: [
            {
              ...event,
              localDateTime: '2000-01-01T00:00',
              repeat: { every: 'year', startYear: 2002 },
            },
          ],
        })
      ).status,
    ).toBe(400);
    await call(ana, 'PATCH', `/api/decks/${deck.id}`, { access: 'link' });
    const res = await page(null, deck.id);
    expect(res.html).toContain('data-every="year" data-start-year="1990"');
    expect(res.html).toMatch(/Ana turns <span data-years>\d{2}<\/span>/);
    expect(res.html).toContain('data-first="2000-06-14T00:00"');
    expect(res.html).not.toContain('<time datetime="2000');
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
    const pw = await deckWith({ access: 'password', password: 'snowfall' });
    expect((await page(ana, pw.id)).html).toContain('Visitors need the password; you don’t.');
    expect((await page(ana, pw.id)).html).toContain('class="dm-moment');
  });

  async function unlock(ref: string, password: string, headers: Record<string, string> = {}) {
    return app.request(`/d/${ref}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: BASE.origin,
        ...headers,
      },
      body: new URLSearchParams({ password }).toString(),
    });
  }

  it('asks visitors for the password, then remembers it until it changes', async () => {
    const deck = await deckWith({ access: 'password', password: 'snowfall', slug: 'snow' });
    const gate = await page(null, 'snow');
    expect(gate.status).toBe(200);
    expect(gate.html).toContain('Enter the password');
    expect(gate.html).toContain('Winter &lt;3');
    expect(gate.html).not.toContain('class="dm-moment');
    expect(gate.html).not.toContain('snow.jpg');

    // The gate wears the deck's theme (M28): its ink and fonts, not Classic's.
    await call(ana, 'PATCH', `/api/decks/${deck.id}`, { theme: { preset: 'winter' } });
    const themed = (await page(null, 'snow')).html;
    const winter = resolveTheme(DEFAULT_SETTINGS.defaultTheme, { preset: 'winter' });
    expect(themed).toContain('class="dm-gate dm-gate-themed"');
    expect(themed).toContain(`--dm-display:${fontStack(winter.display).replaceAll("'", '&#39;')}`);
    expect(themed).toContain(`<meta name="theme-color" content="${winter.ink}">`);

    const wrong = await unlock('snow', 'sunshine');
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toContain('That isn’t the password');

    const right = await unlock('snow', 'snowfall');
    expect(right.status).toBe(303);
    const cookie = right.headers.getSetCookie()[0] ?? '';
    expect(cookie).toMatch(/^daymark\.unlock\.[0-9a-f-]+=/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Path=/d/');
    const opened = await app.request('/d/snow', {
      headers: { cookie: cookie.split(';')[0] ?? '' },
    });
    expect(await opened.text()).toContain('class="dm-moment');

    // A new password locks the old cookie out.
    await call(ana, 'PATCH', `/api/decks/${deck.id}`, { password: 'new snowfall' });
    const again = await app.request('/d/snow', { headers: { cookie: cookie.split(';')[0] ?? '' } });
    expect(await again.text()).toContain('Enter the password');
  });

  it('opens a deck whose password was hashed before 1.0, and hashes it again at today’s cost', async () => {
    const deck = await deckWith({ access: 'password', password: 'snowfall', slug: 'old-snow' });
    // As stored before M46: scrypt N=2^14, r=8, p=1, in three parts.
    const salt = Buffer.alloc(16, 3);
    const legacy = [
      'scrypt',
      salt.toString('base64url'),
      scryptSync('snowfall', salt, 32, { N: 16384, r: 8, p: 1 }).toString('base64url'),
    ].join('$');
    db.run(sql`update decks set password_hash = ${legacy} where id = ${deck.id}`);
    const right = await unlock('old-snow', 'snowfall');
    expect(right.status).toBe(303);
    const stored = findDeckByRef(db, 'old-snow')?.passwordHash ?? '';
    expect(stored.split('$').slice(0, 3)).toEqual([
      'scrypt',
      '32768.8.3',
      salt.toString('base64url'),
    ]);
    // The cookie it gave, and the next check, work with the new hash.
    const cookie = (right.headers.getSetCookie()[0] ?? '').split(';')[0] ?? '';
    expect(await (await app.request('/d/old-snow', { headers: { cookie } })).text()).toContain(
      'class="dm-moment',
    );
    expect((await unlock('old-snow', 'snowfall')).status).toBe(303);
  });

  it('never stores the password, and needs one before access by password', async () => {
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Spring' })).body as Deck;
    expect((await call(ana, 'PATCH', `/api/decks/${deck.id}`, { access: 'password' })).status).toBe(
      400,
    );
    const set = await call(ana, 'PATCH', `/api/decks/${deck.id}`, {
      access: 'password',
      password: 'blossoms',
    });
    expect(set.body).toMatchObject({ access: 'password', hasPassword: true });
    expect(JSON.stringify(set.body)).not.toContain('blossoms');
    const stored = findDeckByRef(db, deck.id)?.passwordHash;
    expect(stored).toMatch(/^scrypt\$/);
    expect(stored).not.toContain('blossoms');
    expect((await call(ana, 'PATCH', `/api/decks/${deck.id}`, { password: null })).status).toBe(
      400,
    );
  });

  it('stops guessing after ten wrong passwords', async () => {
    await deckWith({ access: 'password', password: 'snowfall', slug: 'guess' });
    for (let i = 0; i < 10; i++)
      expect((await unlock('guess', `wrong ${String(i)}`)).status).toBe(401);
    expect((await unlock('guess', 'snowfall')).status).toBe(429);
  });

  it('keeps the count of guesses when the server starts again, for a quarter of an hour', async () => {
    let clock = Date.now();
    const again = () => {
      app = createApp({
        db,
        auth,
        baseUrl: BASE,
        mode: 'multi-user',
        secret: SECRET,
        now: () => clock,
      });
    };
    again();
    await deckWith({ access: 'password', password: 'snowfall', slug: 'asleep' });
    for (let i = 0; i < 10; i++) await unlock('asleep', `wrong ${String(i)}`);
    again();
    expect((await unlock('asleep', 'snowfall')).status).toBe(429);
    clock += 15 * 60_000;
    expect((await unlock('asleep', 'snowfall')).status).toBe(303);
  });

  it('counts guesses by the address the proxy added, and before checking them', async () => {
    await deckWith({ access: 'password', password: 'snowfall', slug: 'proxy' });
    // A visitor making up the first X-Forwarded-For entry each time still hits the limit.
    const tries = Array.from({ length: 12 }, (_, i) =>
      unlock('proxy', 'wrong', { 'x-forwarded-for': `10.0.0.${String(i)}, 203.0.113.7` }),
    );
    const statuses = (await Promise.all(tries)).map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(2);
  });

  it('counts everyone in one IPv6 network as one visitor', async () => {
    await deckWith({ access: 'password', password: 'snowfall', slug: 'six' });
    const from = (ip: string) => unlock('six', 'wrong', { 'x-forwarded-for': ip });
    for (let i = 0; i < 10; i++) {
      expect((await from(`2001:db8:1:1::${String(i + 1)}`)).status).toBe(401);
    }
    expect((await from('2001:db8:1:1:aaaa::1')).status).toBe(429);
    expect((await from('2001:db8:1:2::1')).status).toBe(401);
  });

  it('never closes the gate for others when the password is left empty', async () => {
    await deckWith({ access: 'password', password: 'snowfall', slug: 'empty' });
    await deckWith({ access: 'password', password: 'blossoms', slug: 'other' });
    for (let i = 0; i < 9; i++) expect((await unlock('empty', '')).status).toBe(401);
    expect((await unlock('other', 'blossoms')).status).toBe(303);
  });

  async function ics(as: Who | null, path: string, cookie?: string) {
    const headers: Record<string, string> = {};
    if (as || cookie) headers.cookie = [as?.cookie, cookie].filter(Boolean).join('; ');
    const res = await app.request(path, { headers });
    return { status: res.status, text: await res.text(), headers: res.headers };
  }

  it('offers each moment to a calendar, and a feed for a deck shared by link', async () => {
    await deckWith({ access: 'link', slug: 'cal' });
    const html = (await page(null, 'cal')).html;
    expect(html).toContain('aria-label="Add to calendar"');
    expect(html).toContain('href="webcal://localhost:3000/d/cal/calendar.ics"');
    const eventId = /href="\/d\/cal\/calendar\/([^"]+)\.ics" download/.exec(html)?.[1];
    expect(eventId).toBeTruthy();
    expect(html).toContain('https://calendar.google.com/calendar/render?action=TEMPLATE');

    const one = await ics(null, `/d/cal/calendar/${eventId ?? ''}.ics`);
    expect(one.status).toBe(200);
    expect(one.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect(one.headers.get('content-disposition')).toBe(
      'attachment; filename="counting-down-to-midnight-together.ics"',
    );
    expect(one.text).toContain('SUMMARY:Counting down to midnight\\, together');
    expect(one.text).toContain(`UID:${eventId ?? ''}@localhost`);
    expect(one.text).toContain('URL:http://localhost:3000/d/cal');

    const feed = await ics(null, '/d/cal/calendar.ics');
    expect(feed.status).toBe(200);
    expect(feed.text).toContain('X-WR-CALNAME:Winter <3');
    expect(feed.text.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect((await ics(null, `/d/cal/calendar/nothing.ics`)).status).toBe(404);
  });

  it('leaves hidden moments out of the feed and their own file', async () => {
    const deck = await deckWith({ access: 'link', slug: 'hid' });
    const hidden = (
      await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
        ...event,
        headline: 'A surprise party',
        visible: false,
      })
    ).body as DeckEvent;
    const feed = await ics(null, '/d/hid/calendar.ics');
    expect(feed.text.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(feed.text).not.toContain('surprise');
    expect((await ics(null, `/d/hid/calendar/${hidden.id}.ics`)).status).toBe(404);
    expect((await ics(ana, `/d/hid/calendar/${hidden.id}.ics`)).status).toBe(404);
  });

  it('answers for private and disabled decks like missing ones, but not to their owner', async () => {
    const missing = await ics(null, '/d/nothing-here/calendar.ics');
    expect(missing.status).toBe(404);
    for (const patch of [{ slug: 'shut' }, { access: 'link', slug: 'shut', enabled: false }]) {
      const deck = await deckWith(patch);
      for (const ref of ['shut', deck.id]) {
        const res = await ics(null, `/d/${ref}/calendar.ics`);
        expect(res.status).toBe(404);
        expect(res.text).toBe(missing.text);
        expect((await ics(ben, `/d/${ref}/calendar.ics`)).status).toBe(404);
      }
      const own = await ics(ana, `/d/${deck.id}/calendar.ics`);
      expect(own.status).toBe(200);
      expect(own.text).toContain('BEGIN:VEVENT');
      // The owner's page has no feed to offer: nobody else could subscribe to it.
      expect((await page(ana, deck.id)).html).not.toContain('webcal:');
      await call(ana, 'PATCH', `/api/decks/${deck.id}`, { slug: null });
    }
  });

  it('offers a password deck’s moments one at a time, after the gate, and no feed', async () => {
    await deckWith({ access: 'password', password: 'snowfall', slug: 'pw' });
    expect((await ics(null, '/d/pw/calendar.ics')).status).toBe(404);
    const cookie = (await unlock('pw', 'snowfall')).headers.getSetCookie()[0]?.split(';')[0] ?? '';
    expect((await ics(null, '/d/pw/calendar.ics', cookie)).status).toBe(404);
    const html = (await ics(null, '/d/pw', cookie)).text;
    expect(html).toContain('aria-label="Add to calendar"');
    expect(html).not.toContain('webcal:');
    const id = /href="\/d\/pw\/calendar\/([^"]+)\.ics"/.exec(html)?.[1] ?? '';
    expect(id).not.toBe('');
    expect((await ics(null, `/d/pw/calendar/${id}.ics`)).status).toBe(404);
    expect((await ics(null, `/d/pw/calendar/${id}.ics`, cookie)).status).toBe(200);
    expect((await ics(ana, '/d/pw/calendar.ics')).status).toBe(200);
  });

  it('lets the gate post its own origin, which a no-referrer policy would hide', async () => {
    await deckWith({ access: 'password', password: 'snowfall', slug: 'policy' });
    const gate = await app.request('/d/policy');
    expect(gate.headers.get('referrer-policy')).toBe('same-origin');
  });

  it('refuses a password form from another site', async () => {
    await deckWith({ access: 'password', password: 'snowfall', slug: 'other' });
    expect((await unlock('other', 'snowfall', { origin: 'https://evil.example' })).status).toBe(
      403,
    );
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
  });

  it('greets visitors at / with the landing page, unless an admin switched it off', async () => {
    const page = await app.request('/');
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('For the things worth <em>looking forward to</em>');
    // The moments gallery: six pictures, nine more behind See more, all served from the build.
    expect(html.match(/class="card"/g)).toHaveLength(15);
    expect(html).toContain(
      '<summary class="btn btn-quiet"><span class="see">See more moments</span>',
    );
    expect(html).toContain('/assets/landing/christmas-cabin.webp');
    // Registration is closed here, so the page invites signing in, not signing up.
    expect(html).not.toContain('Create your first deck');
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self'");
    withMail();
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    expect(await (await app.request('/')).text()).toContain('Create your first deck');

    await call(admin, 'PATCH', '/api/settings', { landingPage: false });
    const root = await app.request('/');
    expect(root.status).toBe(302);
    expect(root.headers.get('location')).toBe('/app');
  });

  it('shows what a deck can do, promising only what this instance offers', async () => {
    withMail();
    const shots = async () => {
      const html = await (await app.request('/')).text();
      return {
        html,
        // Screenshots of Daymark itself, sized and lazy so they cost nothing before they scroll in.
        lazy: [...html.matchAll(/<img src="\/assets\/landing\/screens\/[^"]+"[^>]*>/g)].every(
          ([img]) => /width="\d+" height="\d+" alt="[^"]+" loading="lazy"/.test(img),
        ),
      };
    };
    const first = await shots();
    let { html } = first;
    expect(html).toContain('What a deck can do');
    expect(html.match(/\/assets\/landing\/screens\//g)).toHaveLength(6);
    expect(first.lazy).toBe(true);
    // Mail is set up but push isn't, so there are no reminders at all; guest books and MCP are off
    // until an admin turns them on.
    expect(html).not.toContain('reminded by');
    expect(html).not.toContain('guest book');
    expect(html).not.toContain('MCP');
    expect(html).not.toContain('sign in with');

    await call(admin, 'PATCH', '/api/settings', { guestBooks: true, guestPhotos: true, mcp: true });
    ({ html } = await shots());
    expect(html).toContain('A guest book</b> on each moment');
    expect(html).toContain('photographs from the guests themselves');
    expect(html).toContain('MCP endpoint');
    await call(admin, 'PATCH', '/api/settings', {
      guestBooks: false,
      guestPhotos: true,
      mcp: false,
    });
    ({ html } = await shots());
    expect(html).not.toContain('guests themselves');

    await call(admin, 'PATCH', '/api/settings', { landingPage: false });
    const root = await app.request('/');
    expect(root.status).toBe(302);
    expect(root.headers.get('location')).toBe('/app');
  });
});

describe('the Android app’s links (M49)', () => {
  const path = '/.well-known/assetlinks.json';

  it('vouches for no app unless told to', async () => {
    expect((await app.request(path)).status).toBe(404);
  });

  it('names the app and its certificate, as JSON and without a redirect', async () => {
    const certificates = [Array(32).fill('AB').join(':')];
    const appLinks = { packageName: 'com.example.daymark', certificates };
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', appLinks });
    const res = await app.request(path);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.json()).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.example.daymark',
          sha256_cert_fingerprints: certificates,
        },
      },
    ]);
  });

  it('has a page for a sign-in the browser kept, only where it vouches for the app', async () => {
    expect((await app.request('/connected')).status).toBe(404);
    const appLinks = { packageName: 'com.example.daymark', certificates: ['AB'] };
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', appLinks });
    expect(await (await app.request('/api/instance')).json()).toMatchObject({ appLinks: true });
    // Always the same address: nothing from the request goes along.
    const res = await app.request('/connected?code=abc&next=https://example.com');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app/connected');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

describe('search engines', () => {
  const text = async (path: string) => {
    const res = await app.request(path);
    return { status: res.status, type: res.headers.get('content-type'), body: await res.text() };
  };

  it('keeps every crawler out by default, with no sitemap and a noindex landing page', async () => {
    expect(await text('/robots.txt')).toEqual({
      status: 200,
      type: 'text/plain; charset=UTF-8',
      body: 'User-agent: *\nAllow: /privacy$\nDisallow: /\n',
    });
    expect((await app.request('/sitemap.xml')).status).toBe(404);
    const page = await app.request('/');
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(await page.text()).toContain('<meta name="robots" content="noindex, nofollow">');
  });

  it('opens the landing page to crawlers and lists it once an admin turns indexing on', async () => {
    expect((await call(ana, 'PATCH', '/api/settings', { searchIndexing: true })).status).toBe(403);
    await call(admin, 'PATCH', '/api/settings', { searchIndexing: true });
    const robots = await text('/robots.txt');
    expect(robots.body).toContain('User-agent: *\nAllow: /\n');
    expect(robots.body).toContain('Disallow: /api/\n');
    expect(robots.body).toContain('Sitemap: http://localhost:3000/sitemap.xml\n');
    expect(robots.body).not.toMatch(/^Disallow: \/$/m);
    const sitemap = await text('/sitemap.xml');
    expect(sitemap.status).toBe(200);
    expect(sitemap.type).toBe('application/xml; charset=utf-8');
    expect(sitemap.body).toContain('<url><loc>http://localhost:3000/</loc></url>');
    const page = await app.request('/');
    expect(page.headers.get('x-robots-tag')).toBeNull();
    expect(await page.text()).toContain(
      '<meta name="robots" content="index, follow, max-image-preview:large">',
    );

    // Without a landing page there is nothing to index.
    await call(admin, 'PATCH', '/api/settings', { landingPage: false });
    expect((await text('/robots.txt')).body).toBe('User-agent: *\nAllow: /privacy$\nDisallow: /\n');
    expect((await app.request('/sitemap.xml')).status).toBe(404);
  });

  it('keeps public decks noindex with indexing on', async () => {
    await call(admin, 'PATCH', '/api/settings', { searchIndexing: true });
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Summer' })).body as Deck;
    await call(ana, 'POST', `/api/decks/${deck.id}/events`, event);
    await call(ana, 'PATCH', `/api/decks/${deck.id}`, { access: 'link' });
    const res = await app.request(`/d/${deck.id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const html = await res.text();
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    // Its own manifest (M19), so “Add to Home Screen” opens the deck.
    expect(html).toContain(`<link rel="manifest" href="/d/${deck.id}/manifest.webmanifest"`);
    expect(html).toContain('<link rel="icon" href="/favicon.ico" sizes="32x32">');
  });

  it('describes the landing page for search engines and link previews', async () => {
    const html = await (await app.request('/')).text();
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).toMatch(/<h1>[^]*countdowns[^]*<\/h1>/);
    const description = /<meta name="description" content="([^"]*)">/.exec(html)?.[1] ?? '';
    expect(description.length).toBeGreaterThan(50);
    expect(description.length).toBeLessThan(160);
    expect(html).toContain('<link rel="canonical" href="http://localhost:3000/">');
    expect(html).toContain('<meta property="og:url" content="http://localhost:3000/">');
    expect(html).toContain(
      '<meta property="og:image" content="http://localhost:3000/social-card.png">',
    );
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
    for (const link of [
      '/favicon.ico',
      '/icon.svg',
      '/apple-touch-icon.png',
      '/manifest.webmanifest',
    ])
      expect(html).toContain(`href="${link}"`);
    const json = /<script type="application\/ld\+json">([^<]*)<\/script>/.exec(html)?.[1];
    const data = JSON.parse(json ?? '[]') as { '@type': string; url: string }[];
    expect(data.map((d) => [d['@type'], d.url])).toEqual([
      ['SoftwareApplication', 'http://localhost:3000/'],
      ['VideoObject', undefined],
      ['WebSite', 'http://localhost:3000/'],
      ['FAQPage', undefined],
    ]);
  });

  it('answers the FAQ on the page and as FAQPage, the same words in both', async () => {
    const html = await (await app.request('/')).text();
    const json = /<script type="application\/ld\+json">([^<]*)<\/script>/.exec(html)?.[1];
    const data = JSON.parse(json ?? '[]') as {
      '@type': string;
      mainEntity?: { '@type': string; name: string; acceptedAnswer: { text: string } }[];
    }[];
    const faq = data.find((d) => d['@type'] === 'FAQPage')?.mainEntity ?? [];
    expect(faq.length).toBeGreaterThanOrEqual(6);
    for (const q of faq) {
      expect(q['@type']).toBe('Question');
      expect(html).toContain(`<dt>${q.name}</dt>`);
      // The page escapes its apostrophes; the answers hold none, so the words match as they are.
      expect(html).toContain(`<dd>${q.acceptedAnswer.text}</dd>`);
      expect(q.acceptedAnswer.text).toMatch(/^(Yes|No|Only)\b/);
    }
  });

  it('keeps the landing page under its size budget', async () => {
    // About 36 KB (9 KB gzipped) with M13's FAQ, whose answers FAQPage must repeat, M40's features
    // and the footer's privacy link, and the fallback font faces that keep the headline from
    // jumping; raise the budget only on purpose: it is the first paint. Screenshots load lazily.
    const BUDGET = 38 * 1024;
    const bytes = (await (await app.request('/')).arrayBuffer()).byteLength;
    expect(bytes).toBeLessThan(BUDGET);
  });
});

describe('content pages', () => {
  const PAGES = [
    '/countdown/birthday',
    '/countdown/wedding',
    '/countdown/trip',
    '/countdown/christmas',
    '/countdown/reunion',
    '/self-hosting',
    '/privacy',
  ];

  it('renders each page with one h1, a canonical address and a description, without script', async () => {
    for (const path of PAGES) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
      const html = await res.text();
      expect(html.match(/<h1[ >]/g), path).toHaveLength(1);
      expect(html).toContain(`<link rel="canonical" href="http://localhost:3000${path}">`);
      const description = /<meta name="description" content="([^"]*)">/.exec(html)?.[1] ?? '';
      expect(description.length, path).toBeGreaterThan(50);
      expect(description.length, path).toBeLessThan(160);
      expect(/<title>([^<]*)<\/title>/.exec(html)?.[1]).toMatch(/· Daymark$/);
      expect(html).not.toContain('<script src');
      expect(html).not.toContain('<script type="module"');
      // Every page links to every other, so crawlers find them all.
      for (const other of PAGES) expect(html, path).toContain(`href="${other}"`);
    }
  });

  it('shows each use case with a live demo deck and a way to make one', async () => {
    const html = await (await app.request('/countdown/wedding')).text();
    expect(html).toMatch(/<h1>[^]*wedding countdown[^]*<\/h1>/i);
    expect(html).toContain('<iframe src="/countdown/wedding/demo"');
    expect(html).toContain('<a class="btn btn-primary" href="/app">Sign in</a>');
    expect(html).toMatch(/<b>Sofie and Malik say yes<\/b><span>in \d+ days<\/span>/);

    const demo = await app.request('/countdown/wedding/demo');
    expect(demo.status).toBe(200);
    expect(demo.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const deck = await demo.text();
    expect(deck).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(deck).toContain('Sofie and Malik say yes');
    expect(deck).toContain('src="/assets/deck.js"');
    // The wedding's quiet theme loads its own two fonts, beside the default ones.
    expect(deck).toContain('<link rel="stylesheet" href="/fonts/eb-garamond.css">');
    expect(deck).toContain('<link rel="stylesheet" href="/fonts/inter.css">');
    expect(deck).toContain('<meta name="theme-color" content="#161616">');

    // With registration open, the button says what it makes.
    withMail();
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    expect(await (await app.request('/countdown/wedding')).text()).toContain(
      '<a class="btn btn-primary" href="/app">Create a wedding deck</a>',
    );
  });

  it('keeps the demo decks out of everyone’s decks', async () => {
    await app.request('/countdown/birthday');
    await app.request('/countdown/birthday/demo');
    for (const who of [admin, ana]) {
      expect((await call(who, 'GET', '/api/decks')).body).toEqual([]);
    }
    expect((await app.request('/d/demo-birthday')).status).toBe(404);
  });

  it('answers 404 for a use case that does not exist', async () => {
    expect((await app.request('/countdown/funeral')).status).toBe(404);
    expect((await app.request('/countdown/constructor')).status).toBe(404);
    expect((await app.request('/countdown/toString/demo')).status).toBe(404);
  });

  it('keeps the pages, the demos and llms.txt out of search engines until indexing is on', async () => {
    for (const path of PAGES) {
      const res = await app.request(path);
      expect(res.headers.get('x-robots-tag'), path).toBe('noindex, nofollow');
      expect(await res.text()).toContain('<meta name="robots" content="noindex, nofollow">');
    }
    expect((await app.request('/llms.txt')).status).toBe(404);

    await call(admin, 'PATCH', '/api/settings', { searchIndexing: true });
    for (const path of PAGES) {
      const res = await app.request(path);
      expect(res.headers.get('x-robots-tag'), path).toBeNull();
      expect(await res.text()).toContain(
        '<meta name="robots" content="index, follow, max-image-preview:large">',
      );
    }
    const sitemap = await (await app.request('/sitemap.xml')).text();
    for (const path of ['/', ...PAGES]) {
      expect(sitemap).toContain(`<url><loc>http://localhost:3000${path}</loc></url>`);
    }
    expect(sitemap).not.toContain('/demo');
    expect(sitemap).not.toContain('llms.txt');
    const robots = await (await app.request('/robots.txt')).text();
    expect(robots).not.toMatch(/^Disallow: \/(countdown|self-hosting)/m);

    const llms = await app.request('/llms.txt');
    expect(llms.status).toBe(200);
    expect(llms.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    const text = await llms.text();
    expect(text).toMatch(/^# Daymark\n\n> /);
    for (const path of ['/', ...PAGES]) expect(text).toContain(`(http://localhost:3000${path})`);
    expect(text).toContain('(https://github.com/sayang-studio/Daymark)');

    // Without a landing page, the content pages go too.
    await call(admin, 'PATCH', '/api/settings', { landingPage: false });
    // All but the privacy policy, which sign-in providers link to.
    for (const path of [...PAGES.filter((p) => p !== '/privacy'), '/countdown/trip/demo']) {
      const res = await app.request(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get('location')).toBe('/app');
    }
    expect((await app.request('/llms.txt')).status).toBe(404);
  });
});

describe('privacy policy', () => {
  it('says what Android’s own list of widgets shows, and what signing out takes away', async () => {
    const html = await (await app.request('/privacy')).text();
    expect(html).toContain('On Android 15 and later, Android’s own list of widgets');
    expect(html).toContain('Signing out takes your account’s moments out of that list');
  });

  it('says what is kept and how to delete it, and stays up with the landing page off', async () => {
    let html = await (await app.request('/privacy')).text();
    expect(html).toContain('<h2>What it keeps, and why.</h2>');
    expect(html).toContain('id="delete"');
    // No provider keys: no paragraph about one, and no contact address to show.
    expect(html).not.toContain('id="sign-in"');
    expect(html).toContain('ask the admin of this Daymark');

    await call(admin, 'PATCH', '/api/settings', { landingPage: false });
    const res = await app.request('/privacy');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    app = createApp({
      db,
      auth,
      baseUrl: BASE,
      mode: 'multi-user',
      contactEmail: 'privacy@example.com',
      providers: {
        google: { clientId: 'id', clientSecret: 'secret' },
        facebook: { clientId: 'id', clientSecret: 'secret' },
      },
    });
    html = await (await app.request('/privacy')).text();
    expect(html).toContain('<h2>Signing in with Google or Facebook.</h2>');
    expect(html).toContain('Signed in with Facebook? Remove Daymark in');
    expect(html).not.toContain('GitHub');
    expect(html).toContain('<a href="mailto:privacy@example.com">privacy@example.com</a>');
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

  it('asks for the email too when there is more than one account', async () => {
    // Made while the instance took more people; single-owner mode was switched on later.
    db.run(sql`insert into users (id, name, email, role, email_verified, created_at, updated_at)
      select 'second', 'Second', 'second@example.com', role, 1, created_at, updated_at from users limit 1`);
    app = createApp({ db, auth, baseUrl: BASE, mode: 'single-owner' });
    const res = await post('/api/owner/sign-in', { password: PASSWORD });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'email-needed' });
  });
});

describe('images', () => {
  // A 1 × 1 PNG.
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  let mediaDir: string;

  beforeEach(() => {
    mediaDir = mkdtempSync(join(tmpdir(), 'daymark-media-'));
    app = createApp({
      db,
      auth,
      baseUrl: BASE,
      mode: 'multi-user',
      store: folderStore(mediaDir),
      prepareImage,
    });
  });
  afterEach(() => rmSync(mediaDir, { recursive: true, force: true }));

  async function upload(
    as: Who,
    path: string,
    file: Uint8Array,
    fields: Record<string, string> = {},
  ) {
    const form = new FormData();
    form.set('file', new File([file], 'photo.png', { type: 'image/png' }));
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    const res = await app.request(path, {
      method: 'POST',
      headers: { origin: BASE.origin, cookie: as.cookie },
      body: form,
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it('stores an upload in its owner’s folder and serves it from /media', async () => {
    const res = await upload(ana, '/api/images', PNG);
    expect(res.status).toBe(201);
    const source = res.body.source as { kind: string; key: string };
    expect(source.key).toMatch(new RegExp(`^uploads/${ana.id}/[0-9a-f-]{36}$`));
    expect(res.body).toMatchObject({ width: 1, height: 1 });

    const media = await app.request(`/media/${source.key}?w=500`);
    expect(media.status).toBe(200);
    expect(media.headers.get('content-type')).toBe('image/webp');
    expect(media.headers.get('cache-control')).toContain('immutable');
    expect((await app.request('/media/uploads/nobody/nothing')).status).toBe(404);
    expect((await app.request('/media/elsewhere/x')).status).toBe(404);
    expect((await app.request('/media/%E0%A4%A')).status).toBe(404);
  });

  it('refuses files that are not images, and uploads while they are switched off', async () => {
    expect((await upload(ana, '/api/images', new TextEncoder().encode('hello'))).status).toBe(415);
    await call(admin, 'PATCH', '/api/settings', {
      imageSources: { uploads: false, library: true, urls: true },
    });
    expect((await upload(ana, '/api/images', PNG)).status).toBe(403);
  });

  it('lets an event use only its owner’s uploads and existing library images', async () => {
    const mine = (await upload(ana, '/api/images', PNG)).body.source;
    const deck = (await call(ben, 'POST', '/api/decks', { name: 'Ben’s' })).body as Deck;
    const withImage = (source: unknown) => ({ ...event, images: [{ source }] });
    // Ben can't show Ana's photograph, nor a library key that doesn't exist.
    expect((await call(ben, 'POST', `/api/decks/${deck.id}/events`, withImage(mine))).status).toBe(
      400,
    );
    expect(
      (
        await call(
          ben,
          'POST',
          `/api/decks/${deck.id}/events`,
          withImage({ kind: 'library', key: 'library/made-up' }),
        )
      ).status,
    ).toBe(400);
    const own = (await upload(ben, '/api/images', PNG)).body.source;
    expect((await call(ben, 'POST', `/api/decks/${deck.id}/events`, withImage(own))).status).toBe(
      201,
    );
  });

  it('keeps the library for admins to fill and everyone to pick from', async () => {
    expect((await upload(ana, '/api/library', PNG, { collection: 'Winter' })).status).toBe(403);
    expect((await upload(admin, '/api/library', PNG)).status).toBe(400);
    const added = await upload(admin, '/api/library', PNG, { collection: 'Winter', alt: 'Snow' });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ collection: 'Winter', alt: 'Snow' });

    const list = await call(ana, 'GET', '/api/library');
    expect(list.body).toHaveLength(1);
    const key = added.body.key as string;
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Ana’s' })).body as Deck;
    const created = await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
      ...event,
      images: [{ source: { kind: 'library', key } }],
    });
    expect(created.status).toBe(201);

    expect(
      (await call(ana, 'PATCH', `/api/library/${String(added.body.id)}`, { alt: 'x' })).status,
    ).toBe(403);
    const patched = await call(admin, 'PATCH', `/api/library/${String(added.body.id)}`, {
      collection: 'Travel',
    });
    expect(patched.body).toMatchObject({ collection: 'Travel' });

    await call(admin, 'PATCH', '/api/settings', {
      imageSources: { uploads: true, library: false, urls: true },
    });
    expect((await call(ana, 'GET', '/api/library')).body).toEqual([]);

    expect((await call(admin, 'DELETE', `/api/library/${String(added.body.id)}`)).status).toBe(204);
    expect((await app.request(`/media/${key}`)).status).toBe(404);
  });

  it('shows the library without an account only where anyone may make one', async () => {
    const added = await upload(admin, '/api/library', PNG, { collection: 'Winter', alt: 'Snow' });
    const settings = (patch: unknown) => call(admin, 'PATCH', '/api/settings', patch);
    const asked = async (path: string, method = 'GET') => {
      const res = await app.request(path, { method, headers: { origin: BASE.origin } });
      return { status: res.status, body: (await res.json()) as unknown };
    };
    const both = async () => [
      (await asked('/api/library')).status,
      (await asked('/api/library/collections')).status,
    ];
    // By invitation only, or once an admin approves: the library is for those let in.
    expect(await both()).toEqual([401, 401]);
    app = createApp({
      db,
      auth,
      baseUrl: BASE,
      mode: 'multi-user',
      store: folderStore(mediaDir),
      prepareImage,
      mailer: { send: () => Promise.resolve() },
    });
    await settings({ registration: 'approval' });
    expect(await both()).toEqual([401, 401]);

    await settings({ registration: 'open' });
    expect((await asked('/api/library')).body).toMatchObject([{ key: added.body.key }]);
    expect((await asked('/api/library/collections')).body).toMatchObject([
      { name: 'Winter', count: 1 },
    ]);
    // Reading only, and nothing else of the API.
    expect((await asked('/api/library', 'POST')).status).toBe(401);
    expect((await asked(`/api/library/${String(added.body.id)}`, 'DELETE')).status).toBe(401);
    expect((await asked('/api/decks')).status).toBe(401);

    await settings({ signUpDomains: ['example.com'] });
    expect(await both()).toEqual([401, 401]);
    await settings({
      signUpDomains: [],
      imageSources: { uploads: true, library: false, urls: true },
    });
    expect(await both()).toEqual([401, 401]);
  });

  it('lets admins make, rename, order and empty collections, and move images in bulk', async () => {
    type Collection = { id: string; name: string; count: number; coverId: string | null };
    const make = async (name: string) =>
      (await call(admin, 'POST', '/api/library/collections', { name })).body as Collection;
    expect((await call(ana, 'POST', '/api/library/collections', { name: 'Winter' })).status).toBe(
      403,
    );
    const winter = await make('Winter');
    const travel = await make('Travel');
    expect((await call(admin, 'POST', '/api/library/collections', { name: 'winter' })).status).toBe(
      409,
    );

    const a = (await upload(admin, '/api/library', PNG, { collectionId: winter.id })).body;
    const b = (await upload(admin, '/api/library', PNG, { collectionId: winter.id })).body;
    expect(a).toMatchObject({ collectionId: winter.id, collection: 'Winter' });
    expect((await upload(admin, '/api/library', PNG, { collectionId: 'nope' })).status).toBe(404);

    // Renaming carries the images along.
    expect(
      (await call(admin, 'PATCH', `/api/library/collections/${winter.id}`, { name: 'Snow' })).body,
    ).toMatchObject({ name: 'Snow', count: 2 });
    expect(
      ((await call(ana, 'GET', '/api/library')).body as { collection: string }[]).map(
        (i) => i.collection,
      ),
    ).toEqual(['Snow', 'Snow']);
    expect(
      (
        await call(admin, 'PATCH', `/api/library/collections/${winter.id}`, {
          coverId: String(b.id),
        })
      ).body,
    ).toMatchObject({ coverId: b.id });
    expect(
      (await call(ana, 'PATCH', `/api/library/collections/${winter.id}`, { name: 'x' })).status,
    ).toBe(403);

    // Order: collections, then images within one.
    expect(
      (await call(admin, 'PUT', '/api/library/collections/order', { ids: [travel.id, winter.id] }))
        .status,
    ).toBe(204);
    expect(
      (
        await call(admin, 'PUT', `/api/library/collections/${winter.id}/order`, {
          ids: [b.id, a.id],
        })
      ).status,
    ).toBe(204);
    const order = (await call(ana, 'GET', '/api/library/collections')).body as Collection[];
    expect(order.map((c) => c.name)).toEqual(['Travel', 'Snow']);
    expect(
      ((await call(ana, 'GET', '/api/library')).body as { id: string }[]).map((i) => i.id),
    ).toEqual([b.id, a.id]);

    // Deleting: only when empty, or after moving the images.
    expect((await call(admin, 'DELETE', `/api/library/collections/${winter.id}`)).status).toBe(409);
    expect(
      (await call(admin, 'POST', '/api/library/move', { ids: [a.id], collectionId: travel.id }))
        .status,
    ).toBe(204);
    expect(
      (await call(admin, 'DELETE', `/api/library/collections/${winter.id}?moveTo=${travel.id}`))
        .status,
    ).toBe(204);
    const left = (await call(admin, 'GET', '/api/library/collections')).body as Collection[];
    expect(left.map((c) => [c.name, c.count])).toEqual([['Travel', 2]]);
    expect((await call(ana, 'POST', '/api/library/delete', { ids: [a.id] })).status).toBe(403);
    expect((await call(admin, 'POST', '/api/library/delete', { ids: [a.id, b.id] })).body).toEqual({
      deleted: [a.id, b.id],
    });
    expect((await app.request(`/media/${String(a.key)}`)).status).toBe(404);
    expect((await call(admin, 'DELETE', `/api/library/collections/${travel.id}`)).status).toBe(204);
  });

  it('exports a deck with its photographs and imports it as a new deck of the importer’s', async () => {
    const photo = (await upload(ana, '/api/images', PNG)).body.source as { key: string };
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Winter, 2027' })).body as Deck;
    await call(ana, 'PATCH', `/api/decks/${deck.id}`, {
      slug: 'winter',
      access: 'password',
      password: 'first frost',
    });
    await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
      ...event,
      images: [
        { source: { kind: 'upload', key: photo.key }, focus: { x: 0.2, y: 0.8 }, alt: 'Snow' },
        { source: { kind: 'url', url: 'https://images.example.com/snow.jpg' } },
      ],
    });

    expect(
      (await app.request(`/api/decks/${deck.id}/export`, { headers: { cookie: ben.cookie } }))
        .status,
    ).toBe(404);
    const res = await app.request(`/api/decks/${deck.id}/export`, {
      headers: { cookie: ana.cookie },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toContain('winter-2027.daymark.zip');
    const archive = new Uint8Array(await res.arrayBuffer());
    const files = await unzip(archive);
    expect([...files.keys()]).toEqual(['deck.json', 'images/1.webp']);
    const doc = JSON.stringify(JSON.parse(new TextDecoder().decode(files.get('deck.json'))));
    expect(doc).not.toContain(photo.key);
    expect(doc).not.toContain('first frost');

    const imported = await app.request('/api/decks/import', {
      method: 'POST',
      headers: { origin: BASE.origin, cookie: ben.cookie, 'content-type': 'application/zip' },
      body: archive,
    });
    expect(imported.status).toBe(201);
    const copy = (await imported.json()) as Deck;
    // The short link is Ana's, and the password never travelled.
    expect(copy).toMatchObject({ name: 'Winter, 2027', slug: null, access: 'private' });
    const [first, second] = copy.events[0]?.images ?? [];
    expect(first).toMatchObject({ focus: { x: 0.2, y: 0.8 }, alt: 'Snow' });
    expect(first?.source.kind === 'upload' && first.source.key).toMatch(
      new RegExp(`^uploads/${ben.id}/`),
    );
    expect(second?.source).toEqual({ kind: 'url', url: 'https://images.example.com/snow.jpg' });
    if (first?.source.kind !== 'upload') throw new Error('expected an upload');
    expect((await app.request(`/media/${first.source.key}`)).status).toBe(200);
  });

  it('keeps a deck’s own photographs (M44): only from its members’ sources, through export, import and a copy', async () => {
    const photo = (await upload(ana, '/api/images', PNG)).body.source as { key: string };
    const bens = (await upload(ben, '/api/images', PNG)).body.source as { key: string };
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Fjord days' })).body as Deck;
    const images = [
      { source: { kind: 'upload', key: photo.key }, focus: { x: 0.3, y: 0.7 }, alt: 'Fjord' },
      { source: { kind: 'url', url: 'https://images.example.com/dusk.jpg' } },
    ];
    // Someone else's upload isn't Ana's to show; a stranger can't touch the deck.
    expect(
      (
        await call(ana, 'PATCH', `/api/decks/${deck.id}`, {
          images: [{ source: { kind: 'upload', key: bens.key } }],
        })
      ).status,
    ).toBe(400);
    expect((await call(ben, 'PATCH', `/api/decks/${deck.id}`, { images })).status).toBe(404);
    expect((await call(ben, 'GET', `/api/decks/${deck.id}`)).status).toBe(404);
    const saved = (await call(ana, 'PATCH', `/api/decks/${deck.id}`, { images })).body as Deck;
    expect(saved.images?.map((i) => i.alt ?? null)).toEqual(['Fjord', null]);

    const copy = (await call(ana, 'POST', `/api/decks/${deck.id}/duplicate`)).body as Deck;
    expect(copy.images?.map((i) => i.source)).toEqual(saved.images?.map((i) => i.source));

    const res = await app.request(`/api/decks/${deck.id}/export`, {
      headers: { cookie: ana.cookie },
    });
    const archive = new Uint8Array(await res.arrayBuffer());
    const files = await unzip(archive);
    expect([...files.keys()]).toEqual(['deck.json', 'images/1.webp']);
    const doc = JSON.parse(new TextDecoder().decode(files.get('deck.json'))) as {
      version: number;
      deck: { images?: unknown[] };
    };
    expect(doc.version).toBe(8);
    expect(doc.deck.images).toHaveLength(2);
    const imported = await app.request('/api/decks/import', {
      method: 'POST',
      headers: { origin: BASE.origin, cookie: ben.cookie, 'content-type': 'application/zip' },
      body: archive,
    });
    expect(imported.status).toBe(201);
    const [first, second] = ((await imported.json()) as Deck).images ?? [];
    expect(first).toMatchObject({ focus: { x: 0.3, y: 0.7 }, alt: 'Fjord' });
    expect(first?.source.kind === 'upload' && first.source.key).toMatch(
      new RegExp(`^uploads/${ben.id}/`),
    );
    expect(second?.source).toEqual({ kind: 'url', url: 'https://images.example.com/dusk.jpg' });
  });

  it('refuses an import that isn’t a Daymark export, and photographs when uploads are off', async () => {
    const send = (body: Uint8Array) =>
      app.request('/api/decks/import', {
        method: 'POST',
        headers: { origin: BASE.origin, cookie: ana.cookie, 'content-type': 'application/zip' },
        body,
      });
    const notZip = await send(new TextEncoder().encode('hello'));
    expect(notZip.status).toBe(400);
    expect(((await notZip.json()) as { error: string }).error).toMatch(/ZIP/);
    const other = await send(zip([{ name: 'deck.json', data: new TextEncoder().encode('{}') }]));
    expect(((await other.json()) as { error: string }).error).toMatch(/not a Daymark deck/);

    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Winter' })).body as Deck;
    const photo = (await upload(ana, '/api/images', PNG)).body.source as { key: string };
    await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
      ...event,
      images: [{ source: { kind: 'upload', key: photo.key } }],
    });
    const res = await app.request(`/api/decks/${deck.id}/export`, {
      headers: { cookie: ana.cookie },
    });
    const archive = new Uint8Array(await res.arrayBuffer());
    await call(admin, 'PATCH', '/api/settings', {
      imageSources: { uploads: false, library: true, urls: true },
    });
    expect((await send(archive)).status).toBe(403);
    expect((await call(ana, 'GET', '/api/decks')).body).toHaveLength(1);
  });
});

describe('shared moments and preview cards', () => {
  // 20 November 2026, noon in Copenhagen: 42 days before the event's midnight.
  const NOW = Date.UTC(2026, 10, 20, 11);
  const painted: CardSpec[] = [];
  const renderCard: CardRenderer = (spec, photo) => {
    painted.push(spec);
    return Promise.resolve(new TextEncoder().encode(JSON.stringify({ spec, photo: !!photo })));
  };

  beforeEach(() => {
    painted.length = 0;
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', now: () => NOW, renderCard });
  });

  async function get(path: string, as: Who | null = null, headers: Record<string, string> = {}) {
    const res = await app.request(path, {
      headers: { ...(as ? { cookie: as.cookie } : {}), ...headers },
    });
    return { status: res.status, headers: res.headers, text: await res.text() };
  }
  const meta = (html: string, property: string) =>
    new RegExp(`<meta (?:property|name)="${property}" content="([^"]*)">`).exec(html)?.[1];

  async function deckOf(patch: Record<string, unknown>) {
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Winter' })).body as Deck;
    const first = (await call(ana, 'POST', `/api/decks/${deck.id}/events`, event))
      .body as DeckEvent;
    const second = (
      await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
        ...event,
        localDateTime: '2027-02-14T19:00',
        headline: 'Fado night',
      })
    ).body as DeckEvent;
    await call(ana, 'PATCH', `/api/decks/${deck.id}`, patch);
    return { deck, first, second };
  }

  it('opens the deck on one moment, or shows that moment alone', async () => {
    const { second } = await deckOf({ access: 'link', slug: 'winter' });
    const page = await get(`/d/winter/${second.id}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('data-opening="1"');
    expect(page.text).toContain('Counting down to midnight, together');
    expect(meta(page.text, 'og:title')).toBe('Fado night, in 86 days');
    expect(meta(page.text, 'og:description')).toBe('14 February 2027 · Winter');
    expect(meta(page.text, 'og:url')).toBe(`http://localhost:3000/d/winter/${second.id}`);
    expect(meta(page.text, 'og:image')).toMatch(
      new RegExp(`^http://localhost:3000/d/winter/${second.id}/card\\.jpg\\?v=[0-9a-f]{16}$`),
    );
    expect(meta(page.text, 'twitter:card')).toBe('summary_large_image');
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const alone = await get(`/d/winter/${second.id}?alone`);
    expect(alone.text).toContain('Fado night');
    expect(alone.text).not.toContain('Counting down to midnight, together');
    expect(meta(alone.text, 'og:url')).toBe(`http://localhost:3000/d/winter/${second.id}?alone`);
  });

  it('says what and when on the deck’s own link, with the opening moment’s card', async () => {
    const { deck } = await deckOf({ access: 'link' });
    const page = await get(`/d/${deck.id}`);
    expect(meta(page.text, 'og:title')).toBe('Winter');
    expect(meta(page.text, 'og:description')).toBe(
      '2 moments to look forward to. Next: Counting down to midnight, together, in 42 days.',
    );
    const image = meta(page.text, 'og:image') ?? '';
    expect(image).toMatch(new RegExp(`/d/${deck.id}/card\\.jpg\\?v=`));

    const card = await get(new URL(image).pathname);
    expect(card.status).toBe(200);
    expect(card.headers.get('content-type')).toBe('image/jpeg');
    expect(card.headers.get('cache-control')).toMatch(/^public, max-age=\d+$/);
    expect(painted[0]).toMatchObject({
      kind: 'moment',
      label: 'Winter',
      title: 'Counting down to midnight, together',
      when: 'In 42 days',
      date: '1 January 2027',
      focus: null,
    });
    // The page names the card by what it shows, and the card answers to that name.
    const etag = card.headers.get('etag') ?? '';
    expect(etag).toBe(`"${new URL(image).searchParams.get('v') ?? ''}"`);
    expect((await get(new URL(image).pathname, null, { 'if-none-match': etag })).status).toBe(304);
  });

  it('keeps a card until its days-left words change, and paints each version once', async () => {
    const { deck } = await deckOf({ access: 'link' });
    const card = await get(`/d/${deck.id}/card.jpg`);
    // Midnight in Copenhagen is 11 hours away; a cache keeps it for at most an hour.
    expect(card.headers.get('cache-control')).toBe('public, max-age=3600');
    await get(`/d/${deck.id}/card.jpg`);
    expect(painted).toHaveLength(1);
  });

  it('answers a moment the deck doesn’t show like a missing deck', async () => {
    const { deck, first } = await deckOf({ access: 'link' });
    await call(ana, 'PATCH', `/api/decks/${deck.id}/events/${first.id}`, { visible: false });
    for (const path of [`/d/${deck.id}/${first.id}`, `/d/${deck.id}/nothing-here`]) {
      expect((await get(path)).status).toBe(404);
      expect((await get(`${path}/card.jpg`)).status).toBe(404);
    }
    // The owner too: a hidden moment has no page.
    expect((await get(`/d/${deck.id}/${first.id}`, ana)).status).toBe(404);
  });

  it('shows private and disabled decks’ moments and cards to their owner only', async () => {
    for (const patch of [{ access: 'private' }, { access: 'link', enabled: false }]) {
      const { deck, second } = await deckOf(patch);
      expect((await get(`/d/${deck.id}/${second.id}`)).status).toBe(404);
      expect((await get(`/d/${deck.id}/card.jpg`)).status).toBe(404);
      expect((await get(`/d/${deck.id}/${second.id}/card.jpg`, ben)).status).toBe(404);

      const own = await get(`/d/${deck.id}/${second.id}`, ana);
      expect(own.status).toBe(200);
      expect(own.text).toContain('class="dm-notice"');
      const card = await get(`/d/${deck.id}/${second.id}/card.jpg`, ana);
      expect(card.status).toBe(200);
      expect(card.headers.get('cache-control')).toBe('private, no-store');
    }
  });

  it('gives a password deck a neutral card and its gate on every moment', async () => {
    const { deck, second } = await deckOf({ access: 'password', password: 'snowfall' });
    const gate = await get(`/d/${deck.id}/${second.id}?alone`);
    expect(gate.text).toContain('<form method="post"');
    expect(gate.text).not.toContain('Fado night');
    expect(gate.text).toContain(`action="/d/${deck.id}/${second.id}?alone"`);
    expect(meta(gate.text, 'og:image')).toBe(`http://localhost:3000/d/${deck.id}/card.jpg`);

    for (const path of [
      `/d/${deck.id}/card.jpg`,
      `/d/${deck.id}/${second.id}/card.jpg`,
      `/d/${deck.id}/made-up/card.jpg`,
    ]) {
      const card = await get(path);
      expect(card.status).toBe(200);
      expect(card.text).not.toContain('Fado night');
      expect(card.text).not.toContain('Winter');
    }
    expect(painted.every((spec) => spec.kind === 'private')).toBe(true);

    const unlocked = await app.request(`/d/${deck.id}/${second.id}?alone`, {
      method: 'POST',
      headers: { origin: BASE.origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'password=snowfall',
    });
    expect(unlocked.status).toBe(303);
    expect(unlocked.headers.get('location')).toBe(`/d/${deck.id}/${second.id}?alone`);
    const cookie = (unlocked.headers.getSetCookie()[0] ?? '').split(';')[0] ?? '';
    const opened = await get(`/d/${deck.id}/${second.id}?alone`, null, { cookie });
    expect(opened.text).toContain('Fado night');
    // Even unlocked, the card stays neutral: it is what the link shows anyone.
    expect(meta(opened.text, 'og:title')).toBe('Fado night, in 86 days');
    await get(new URL(meta(opened.text, 'og:image') ?? '').pathname, null, { cookie });
    expect(painted.at(-1)).toEqual({ kind: 'private' });
  });

  it('answers a card it couldn’t paint with 503, kept by nobody', async () => {
    app = createApp({
      db,
      auth,
      baseUrl: BASE,
      mode: 'multi-user',
      now: () => NOW,
      renderCard: () => Promise.reject(new Error('no fonts')),
    });
    const { deck } = await deckOf({ access: 'link' });
    const card = await get(`/d/${deck.id}/card.jpg`);
    expect(card.status).toBe(503);
    expect(card.headers.get('cache-control')).toBe('no-store');
    expect(card.headers.get('etag')).toBeNull();
  });

  it('falls back to the photograph, and answers 404 for cards, without a painter', async () => {
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', now: () => NOW });
    const { deck } = await deckOf({ access: 'link' });
    expect((await get(`/d/${deck.id}/card.jpg`)).status).toBe(404);
    expect(meta((await get(`/d/${deck.id}`)).text, 'og:image')).toBeUndefined();
  });
});

describe('decks on the Home Screen and offline', () => {
  // A 1 × 1 PNG.
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  let mediaDir: string;
  const cut: { focus: { x: number; y: number }; size: number }[] = [];
  const renderIcon: IconRenderer = (_photo, focus, size) => {
    cut.push({ focus, size });
    return Promise.resolve(new Uint8Array([size % 256]));
  };

  beforeEach(() => {
    cut.length = 0;
    mediaDir = mkdtempSync(join(tmpdir(), 'daymark-install-'));
    app = createApp({
      db,
      auth,
      baseUrl: BASE,
      mode: 'multi-user',
      store: folderStore(mediaDir),
      prepareImage,
      renderIcon,
    });
  });
  afterEach(() => rmSync(mediaDir, { recursive: true, force: true }));

  async function get(path: string, headers: Record<string, string> = {}) {
    const res = await app.request(path, { headers });
    return { status: res.status, headers: res.headers, text: await res.text() };
  }

  /** A deck whose second moment has an uploaded photograph with its focus low and right. */
  async function deckWith(patch: Record<string, unknown>, photo = true) {
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Winter in the mountains' }))
      .body as Deck;
    await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
      ...event,
      images: [{ source: { kind: 'url', url: 'https://images.example.com/snow.jpg' } }],
    });
    let images: unknown[] = [];
    if (photo) {
      const form = new FormData();
      form.set('file', new File([PNG], 'photo.png', { type: 'image/png' }));
      const res = await app.request('/api/images', {
        method: 'POST',
        headers: { origin: BASE.origin, cookie: ana.cookie },
        body: form,
      });
      const { source } = (await res.json()) as { source: unknown };
      images = [{ source, focus: { x: 0.8, y: 0.7 } }];
    }
    await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
      ...event,
      localDateTime: '2027-02-01T09:00',
      headline: 'Ski week',
      images,
    });
    await call(ana, 'PATCH', `/api/decks/${deck.id}`, patch);
    return deck;
  }

  it('gives a shared deck its own manifest, opening it full screen under its name', async () => {
    await deckWith({ access: 'link', slug: 'alps' });
    const page = await get('/d/alps');
    expect(page.text).toContain(
      '<link rel="manifest" href="/d/alps/manifest.webmanifest" crossorigin="use-credentials">',
    );
    expect(page.text).not.toContain('href="/manifest.webmanifest"');
    expect(page.text).toMatch(
      /<link rel="apple-touch-icon" href="\/d\/alps\/apple-touch-icon\.png\?v=[0-9a-f]{12}">/,
    );
    expect(page.text).toContain(
      '<meta name="apple-mobile-web-app-title" content="Winter in the mountains">',
    );
    expect(page.text).toContain('data-install-hint="/d/alps"');

    const manifest = await get('/d/alps/manifest.webmanifest');
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get('content-type')).toBe('application/manifest+json');
    const body = JSON.parse(manifest.text) as Record<string, unknown> & {
      icons: { src: string; sizes: string; purpose: string }[];
    };
    expect(body).toMatchObject({
      id: '/d/alps',
      name: 'Winter in the mountains',
      short_name: 'Winter in the mountains',
      start_url: '/d/alps',
      scope: '/d/alps',
      display: 'fullscreen',
      description: '2 moments to look forward to.',
    });
    expect(body.theme_color).toMatch(/^#[0-9a-f]{6}$/);
    expect(body.icons.map((i) => [i.sizes, i.purpose])).toEqual([
      ['192x192', 'any'],
      ['512x512', 'any'],
      ['512x512', 'maskable'],
    ]);

    // The icons are the first stored photograph, cut at its focus point.
    const icon = await get(body.icons[1]?.src ?? '');
    expect(icon.status).toBe(200);
    expect(icon.headers.get('content-type')).toBe('image/png');
    expect(icon.headers.get('cache-control')).toBe('public, max-age=86400');
    expect(cut).toEqual([{ focus: { x: 0.8, y: 0.7 }, size: 512 }]);
    await get('/d/alps/icon-512.png');
    expect(cut).toHaveLength(1);
    expect((await get('/d/alps/apple-touch-icon.png')).status).toBe(200);
    expect(cut.at(-1)?.size).toBe(180);
  });

  it('uses Daymark’s mark for a deck without a stored photograph', async () => {
    await deckWith({ access: 'link', slug: 'plain' }, false);
    const body = JSON.parse((await get('/d/plain/manifest.webmanifest')).text) as {
      icons: { src: string }[];
    };
    expect(body.icons.map((i) => i.src)).toEqual(['/icon.svg', '/icon-192.png', '/icon-512.png']);
    expect((await get('/d/plain')).text).toContain(
      '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
    );
    const icon = await get('/d/plain/icon-192.png');
    expect(icon.status).toBe(302);
    expect(icon.headers.get('location')).toBe('/icon-192.png');
  });

  it('tells the offline worker to keep only decks anyone with the link may open', async () => {
    const shared = await deckWith({ access: 'link', slug: 'kept' }, false);
    const first = shared.id;
    expect((await get('/d/kept')).headers.get('x-daymark-offline')).toBe('keep');
    // By either address, the page says which deck it is of, so the worker can drop both.
    for (const ref of ['kept', first]) {
      expect((await get(`/d/${ref}`)).headers.get('x-daymark-deck')).toBe(first);
    }
    const moments = (await call(ana, 'GET', `/api/decks/${first}`)).body as Deck;
    const moment = moments.events[0]?.id ?? '';
    expect((await get(`/d/kept/${moment}?alone`)).headers.get('x-daymark-offline')).toBe('keep');
    expect((await get('/d/kept')).text).toContain('<meta name="daymark-offline" content="on">');
    // A mistyped moment link is told apart from a deck that is gone (M19).
    const typo = await get('/d/kept/typo');
    expect(typo.status).toBe(404);
    expect(typo.headers.get('x-daymark-offline')).toBe('no-moment');
    expect((await get('/d/gone/typo')).headers.get('x-daymark-offline')).toBeNull();
    expect((await get('/d/gone')).headers.get('x-daymark-deck')).toBeNull();

    // Private, disabled and password decks are never marked, for visitors or their owner.
    for (const patch of [
      { access: 'private' },
      { access: 'link', enabled: false },
      { access: 'password', password: 'snowfall', enabled: true },
    ]) {
      await call(ana, 'PATCH', `/api/decks/${first}`, patch);
      for (const headers of [{}, { cookie: ana.cookie }]) {
        const page = await get('/d/kept', headers);
        expect(page.headers.get('x-daymark-offline')).toBeNull();
        expect((await get('/d/kept/typo', headers)).headers.get('x-daymark-offline')).toBeNull();
        expect(page.status === 200 || page.status === 404).toBe(true);
      }
    }
    // The gate offers no manifest, and its deck's manifest and icons stay hidden.
    const gate = await get('/d/kept');
    expect(gate.text).toContain('<form method="post"');
    expect(gate.text).toContain('href="/manifest.webmanifest"');
    expect((await get('/d/kept/manifest.webmanifest')).status).toBe(404);
    expect((await get('/d/kept/icon-192.png')).status).toBe(404);
  });

  it('shows a private deck’s manifest and icons to its owner alone, never cached on the way', async () => {
    await deckWith({ access: 'private', slug: 'mine' });
    expect((await get('/d/mine/manifest.webmanifest')).status).toBe(404);
    expect((await get('/d/mine/icon-512.png')).status).toBe(404);
    expect((await get('/d/mine/icon-512.png', { cookie: ben.cookie })).status).toBe(404);
    expect((await get('/d/mine/manifest.webmanifest', { cookie: ana.cookie })).status).toBe(200);
    const icon = await get('/d/mine/icon-512.png', { cookie: ana.cookie });
    expect(icon.status).toBe(200);
    expect(icon.headers.get('cache-control')).toBe('private, no-store');
    // The owner's own page of a private deck says why visitors can't open it, so no hint.
    expect((await get('/d/mine', { cookie: ana.cookie })).text).not.toContain('data-install-hint');
  });

  it('leaves the demo decks without a manifest of their own or the offline worker', async () => {
    const demo = await get('/countdown/birthday/demo');
    expect(demo.text).toContain('href="/manifest.webmanifest"');
    expect(demo.text).not.toContain('daymark-offline');
    expect(demo.text).not.toContain('data-install-hint');
  });
});

describe('embedded countdowns', () => {
  const NOW = Date.UTC(2026, 10, 20, 11);
  const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';

  beforeEach(() => {
    app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', now: () => NOW });
  });

  async function get(path: string, as: Who | null = null) {
    const res = await app.request(path, {
      headers: { 'user-agent': BROWSER, ...(as ? { cookie: as.cookie } : {}) },
    });
    return { status: res.status, headers: res.headers, text: await res.text() };
  }

  async function momentOf(patch: Record<string, unknown>) {
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Lisbon & back' })).body as Deck;
    const moment = (
      await call(ana, 'POST', `/api/decks/${deck.id}/events`, {
        ...event,
        headline: 'Fado night',
        images: [{ source: { kind: 'url', url: 'https://images.example.com/alfama.jpg' } }],
      })
    ).body as DeckEvent;
    await call(ana, 'PATCH', `/api/decks/${deck.id}`, patch);
    return { deck, moment };
  }

  it('shows a moment of a deck shared by link, framable by any site', async () => {
    const { moment } = await momentOf({ access: 'link', slug: 'lisbon' });
    const res = await get(`/e/lisbon/${moment.id}?size=banner&style=light`);
    expect(res.status).toBe(200);
    expect(res.text).toContain('data-daymark-embed');
    expect(res.text).toContain('dm-embed-banner dm-embed-light');
    expect(res.text).toContain('Fado night');
    expect(res.text).toContain('Lisbon &amp; back');
    expect(res.text).toContain('src="https://images.example.com/alfama.jpg"');
    expect(res.text).toContain(
      `href="http://localhost:3000/d/lisbon/${moment.id}" target="_blank"`,
    );
    expect(res.text).toContain('class="dm-embed-credit" href="http://localhost:3000/"');
    expect(res.headers.get('content-security-policy')).toContain('frame-ancestors *');
    expect(res.headers.get('x-frame-options')).toBeNull();
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300');
    // Unknown choices fall back to the dark card.
    expect((await get(`/e/lisbon/${moment.id}?size=huge`)).text).toContain(
      'dm-embed-card dm-embed-dark',
    );
  });

  it('shows the deck’s first photograph (M44) for a moment without one of its own', async () => {
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Fjord days' })).body as Deck;
    const moment = (await call(ana, 'POST', `/api/decks/${deck.id}/events`, event))
      .body as DeckEvent;
    await call(ana, 'PATCH', `/api/decks/${deck.id}`, {
      access: 'link',
      slug: 'fjord',
      images: [{ source: { kind: 'url', url: 'https://images.example.com/fjord.jpg' } }],
    });
    expect((await get(`/e/fjord/${moment.id}`)).text).toContain(
      'src="https://images.example.com/fjord.jpg"',
    );
    const page = (await get('/d/fjord')).text;
    expect(page).toContain('data-backdrop');
    expect(page).toContain('content="https://images.example.com/fjord.jpg"');
  });

  it('keeps every other page from being framed', async () => {
    const { moment } = await momentOf({ access: 'link', slug: 'lisbon' });
    for (const path of ['/d/lisbon', `/d/lisbon/${moment.id}`, '/app', '/e/lisbon']) {
      const res = await get(path);
      expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
      // A page keeps `'self'`; a JSON answer (M42) lets nobody frame it.
      expect(res.headers.get('content-security-policy') ?? "frame-ancestors 'self'").toMatch(
        /frame-ancestors '(self|none)'/,
      );
    }
  });

  it('shows visitors and the owner alike the same quiet card for anything not shared by link', async () => {
    const { moment: hidden } = await momentOf({ access: 'private' });
    const { moment: off } = await momentOf({ access: 'link', enabled: false });
    const { moment: locked } = await momentOf({ access: 'password', password: 'snowfall' });
    const { deck, moment: gone } = await momentOf({ access: 'link' });
    await call(ana, 'PATCH', `/api/decks/${deck.id}/events/${gone.id}`, { visible: false });
    const missing = await get('/e/nothing/here');
    expect(missing.status).toBe(404);
    expect(missing.text).toContain('This countdown isn’t available.');
    expect(missing.headers.get('content-security-policy')).toContain('frame-ancestors *');
    expect(missing.headers.get('cache-control')).toBe('public, max-age=60');
    for (const id of [hidden.id, off.id, locked.id, gone.id]) {
      const ref = (await call(ana, 'GET', '/api/decks')).body as Deck[];
      const owner = ref.find((d) => d.events.some((e) => e.id === id));
      for (const who of [null, ana]) {
        const res = await get(`/e/${owner?.id ?? ''}/${id}`, who);
        expect(res.status).toBe(404);
        expect(res.text).toBe(missing.text);
        expect(res.text).not.toContain('Fado night');
      }
    }
  });

  it('leaves out the Daymark link when an admin turns it off', async () => {
    const { moment } = await momentOf({ access: 'link', slug: 'lisbon' });
    await call(admin, 'PATCH', '/api/settings', { embedCredit: false });
    const res = await get(`/e/lisbon/${moment.id}`);
    expect(res.text).not.toContain('class="dm-embed-credit"');
    expect(res.text).toContain('Open the countdown');
  });

  it('isn’t counted as a view of the deck', async () => {
    const { deck, moment } = await momentOf({ access: 'link' });
    await get(`/e/${deck.id}/${moment.id}`);
    await get(`/e/${deck.id}/${moment.id}`);
    expect((await call(ana, 'GET', '/api/views')).body).toMatchObject({ decks: {} });
  });

  it('serves a script that turns placeholders into iframes on this instance', async () => {
    const res = await get('/embed.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(res.text).toContain('var ORIGIN = "http://localhost:3000";');
    expect(res.text).toContain('"banner":{"w":728,"h":120}');
    expect(res.text).toContain("'[data-daymark]'");
  });
});

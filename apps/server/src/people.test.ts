// Tests for the admin API: people, invitations and disabling.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  addVisitorReminder,
  countVisitorReminders,
  secondStepOf,
  type Db,
  type User,
} from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { folderStore, type ObjectStore } from '@daymark/storage';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import { runCommand } from './cli';
import { joining } from './test-accounts';
import type { Mode } from './config';
import type { Mail } from './mail';
import { countUploads } from './people';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let store: ObjectStore;
let mediaDir: string;
let sent: Mail[];
let admin: Who;
let ana: Who;
let ben: Who;

function start(mode: Mode, withMail = false) {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  sent = [];
  const send = (m: Mail) => {
    sent.push(m);
    return Promise.resolve();
  };
  const mailer = withMail ? { send } : null;
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode, rateLimit: false, mailer });
  app = createApp({ db, auth, baseUrl: BASE, mode, store, mailer });
}

function sessionCookie(res: Response): string {
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .find((c) => c.startsWith('daymark.session_token='));
  if (!cookie) throw new Error(`No session cookie (status ${String(res.status)})`);
  return cookie;
}

async function call(as: Who | string | null, method: string, path: string, json?: unknown) {
  const headers: Record<string, string> = { origin: BASE.origin };
  const cookie = typeof as === 'string' ? as : as?.cookie;
  if (cookie) headers.cookie = cookie;
  if (json !== undefined) headers['content-type'] = 'application/json';
  const res = await app.request(path, {
    method,
    headers,
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: (text ? JSON.parse(text) : null) as Record<string, unknown> | null,
    res,
  };
}

async function signIn(email: string, password = PASSWORD) {
  const res = await app.request('/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE.origin },
    body: JSON.stringify({ email, password }),
  });
  return res;
}

async function signUp(email: string, name: string): Promise<Who> {
  const via = await joining(auth, db, email, name, PASSWORD);
  const res = await app.request(via.path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE.origin },
    body: JSON.stringify(via.json),
  });
  const cookie = sessionCookie(res);
  const me = (await call(cookie, 'GET', '/api/me')).body as User;
  return { ...me, cookie };
}

async function people(mode: Mode = 'multi-user', withMail = false) {
  start(mode, withMail);
  admin = await signUp('cy@example.com', 'Cy');
  // Setting up mails the first admin a link to confirm their address (M35); tests start after.
  sent.length = 0;
  if (mode === 'single-owner') return;
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
}

beforeEach(async () => {
  mediaDir = mkdtempSync(join(tmpdir(), 'daymark-people-'));
  store = folderStore(mediaDir);
  await people();
});
afterEach(() => {
  close();
  rmSync(mediaDir, { recursive: true, force: true });
});

/** A deck of Ana's that anyone with the link may open. */
async function sharedDeck(as: Who) {
  const deck = (await call(as, 'POST', '/api/decks', { name: 'Winter' })).body as { id: string };
  await call(as, 'PATCH', `/api/decks/${deck.id}`, { access: 'link' });
  return deck.id;
}

const tokenOf = (link: string) => new URL(link).pathname.split('/').at(-1) ?? '';

describe('the admin API', () => {
  it('answers 404 to anyone who isn’t an admin, on every route', async () => {
    const routes: [string, string, unknown?][] = [
      ['GET', '/api/admin/users'],
      ['POST', '/api/admin/invites', {}],
      ['DELETE', '/api/admin/invites/x'],
      ['POST', `/api/admin/users/${ben.id}/disable`],
      ['POST', `/api/admin/users/${ben.id}/enable`],
      ['PUT', `/api/admin/users/${ana.id}/role`, { role: 'admin' }],
      ['POST', `/api/admin/users/${ben.id}/password-link`],
      ['GET', `/api/admin/users/${ben.id}/removal`],
      ['DELETE', `/api/admin/users/${ben.id}`],
    ];
    for (const [method, path, json] of routes) {
      expect({ path, status: (await call(ana, method, path, json)).status }).toEqual({
        path,
        status: 404,
      });
      expect((await call(null, method, path, json)).status).toBe(401);
    }
    expect((await call(ana, 'GET', '/api/me')).body).toMatchObject({ role: 'user' });
    expect((await call(admin, 'GET', `/api/admin/users/${ben.id}/removal`)).status).toBe(200);
  });

  it('lists everyone with their role, deck count and last sign-in', async () => {
    await call(ana, 'POST', '/api/decks', { name: 'One' });
    await call(ana, 'POST', '/api/decks', { name: 'Two' });
    const { body } = await call(admin, 'GET', '/api/admin/users');
    const users = (body?.users ?? []) as Record<string, unknown>[];
    expect(users.map((u) => [u.email, u.role, u.decks, u.disabled])).toEqual([
      ['cy@example.com', 'admin', 0, false],
      ['ana@example.com', 'user', 2, false],
      ['ben@example.com', 'user', 0, false],
    ]);
    expect(users.every((u) => typeof u.lastSignInAt === 'string')).toBe(true);
    // Nothing but the summary: no password hashes or sessions.
    expect(Object.keys(users[0] ?? {}).sort()).toEqual(
      [
        'awaitingApproval',
        'createdAt',
        'decks',
        'disabled',
        'email',
        'emailConfirmed',
        'id',
        'lastSignInAt',
        'mustConfirmEmail',
        'name',
        'password',
        'providers',
        'role',
        'secondStep',
        'unlocked',
      ].sort(),
    );
    expect(users[0]?.secondStep).toEqual({ app: false, passkeys: 0 });
  });

  it('tells accounts nobody confirmed from those still waiting for their link, changing none', async () => {
    db.run(
      sql`update users set email_verified = 0, must_confirm_email = 0 where email = 'ana@example.com'`,
    );
    db.run(
      sql`update users set email_verified = 0, must_confirm_email = 1 where email = 'ben@example.com'`,
    );
    const states = async () => {
      const { body } = await call(admin, 'GET', '/api/admin/users');
      return Object.fromEntries(
        (body?.users as Record<string, unknown>[]).map((u) => [
          u.email,
          [u.emailConfirmed, u.mustConfirmEmail],
        ]),
      );
    };
    const first = await states();
    expect(first).toMatchObject({
      'ana@example.com': [false, false],
      'ben@example.com': [false, true],
    });
    expect(await states()).toEqual(first);
  });
});

describe('invitations', () => {
  async function invite(json: unknown = {}) {
    const res = await call(admin, 'POST', '/api/admin/invites', json);
    expect(res.status).toBe(201);
    return res.body as { link: string; invite: { id: string; email: string | null } };
  }

  it('makes an account from a one-time link while sign-up is closed', async () => {
    const { link, invite: made } = await invite({ email: 'Dee@Example.com', role: 'admin' });
    expect(link).toMatch(/^http:\/\/localhost:3000\/app\/invite\/[A-Za-z0-9_-]{43}$/);
    expect(made.email).toBe('dee@example.com');
    const token = tokenOf(link);
    // Only a peppered hash is kept (M42).
    const stored = db.all<{ token_hash: string }>(sql`select token_hash from invites`);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.token_hash).toMatch(/^h1:[0-9a-f]{64}$/);

    expect((await call(null, 'GET', `/api/invites/${token}`)).body).toMatchObject({
      email: 'dee@example.com',
      role: 'admin',
    });
    const accepted = await call(null, 'POST', `/api/invites/${token}`, {
      name: 'Dee',
      email: 'dee@example.com',
      password: PASSWORD,
    });
    expect(accepted.status).toBe(200);
    const cookie = sessionCookie(accepted.res);
    expect((await call(cookie, 'GET', '/api/me')).body).toMatchObject({
      email: 'dee@example.com',
      role: 'admin',
    });

    // Once only.
    expect((await call(null, 'GET', `/api/invites/${token}`)).status).toBe(404);
    const again = await call(null, 'POST', `/api/invites/${token}`, {
      name: 'Eve',
      email: 'eve@example.com',
      password: PASSWORD,
    });
    expect(again.status).toBe(404);
    expect((await call(admin, 'GET', '/api/admin/users')).body?.invites).toEqual([]);
  });

  it('refuses an email that has an account, and keeps the invitation for another try', async () => {
    const token = tokenOf((await invite()).link);
    const taken = await call(null, 'POST', `/api/invites/${token}`, {
      name: 'Ana again',
      email: 'ANA@example.com',
      password: PASSWORD,
    });
    expect(taken.status).toBe(409);
    expect((await call(null, 'GET', `/api/invites/${token}`)).status).toBe(200);
  });

  it('stops working when withdrawn or after seven days', async () => {
    const first = await invite();
    expect((await call(admin, 'DELETE', `/api/admin/invites/${first.invite.id}`)).status).toBe(204);
    expect((await call(null, 'GET', `/api/invites/${tokenOf(first.link)}`)).status).toBe(404);

    const second = await invite();
    db.run(sql`update invites set expires_at = ${Date.now() - 1000}`);
    expect((await call(null, 'GET', `/api/invites/${tokenOf(second.link)}`)).status).toBe(404);
    expect((await call(null, 'GET', '/api/invites/not-a-token')).status).toBe(404);
  });

  it('accepts only one of two people racing for the same link', async () => {
    const token = tokenOf((await invite()).link);
    const results = await Promise.all(
      ['dee', 'eve'].map((n) =>
        call(null, 'POST', `/api/invites/${token}`, {
          name: n,
          email: `${n}@example.com`,
          password: PASSWORD,
        }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
  });

  it('isn’t offered in single-owner mode', async () => {
    close();
    await people('single-owner');
    expect((await call(admin, 'POST', '/api/admin/invites', {})).status).toBe(400);
  });
});

describe('disabling', () => {
  it('ends their sessions, refuses sign-in and hides their shared decks until enabled', async () => {
    const deck = await sharedDeck(ana);
    expect((await app.request(`/d/${deck}`)).status).toBe(200);
    await store.put(`uploads/${ana.id}/a/1280.webp`, new Uint8Array([1]), 'image/webp');
    const photo = `/media/uploads/${ana.id}/a`;
    expect((await app.request(photo)).status).toBe(200);
    addVisitorReminder(db, {
      ...{ deckId: deck, eventId: null, offsets: ['day'], atTime: '09:00' },
      ...{ target: { email: 'guest@example.com' }, confirmed: true, now: new Date() },
    });

    const off = await call(admin, 'POST', `/api/admin/users/${ana.id}/disable`);
    expect(off.body).toMatchObject({ email: 'ana@example.com', disabled: true });
    expect((await call(ana, 'GET', '/api/me')).status).toBe(401);
    expect((await signIn('ana@example.com')).status).toBe(403);
    expect((await app.request(`/d/${deck}`)).status).toBe(404);
    // Their photographs go dark at their own address too, and visitors' addresses go now (M46).
    expect((await app.request(photo)).status).toBe(404);
    expect(countVisitorReminders(db, deck)).toBe(0);
    // Other people's decks are untouched.
    const bens = await sharedDeck(ben);
    expect((await app.request(`/d/${bens}`)).status).toBe(200);

    const on = await call(admin, 'POST', `/api/admin/users/${ana.id}/enable`);
    expect(on.body).toMatchObject({ disabled: false });
    expect((await signIn('ana@example.com')).status).toBe(200);
    expect((await app.request(`/d/${deck}`)).status).toBe(200);
    expect((await app.request(photo)).status).toBe(200);
  });

  it('never disables the admin doing it, or the last admin', async () => {
    expect((await call(admin, 'POST', `/api/admin/users/${admin.id}/disable`)).status).toBe(400);
    await call(admin, 'PUT', `/api/admin/users/${ana.id}/role`, { role: 'admin' });
    const anaAdmin = { ...ana, role: 'admin' as const };
    await call(admin, 'POST', `/api/admin/users/${ben.id}/disable`);
    // Ana may disable Cy while she stays; then she is the last admin who can sign in.
    expect((await call(anaAdmin, 'POST', `/api/admin/users/${admin.id}/disable`)).status).toBe(200);
    const demote = await call(anaAdmin, 'PUT', `/api/admin/users/${ana.id}/role`, {
      role: 'user',
    });
    expect(demote.status).toBe(409);
    expect(demote.body).toMatchObject({ code: 'last-admin' });
  });
});

describe('roles', () => {
  it('makes someone an admin and back, but keeps one admin', async () => {
    const up = await call(admin, 'PUT', `/api/admin/users/${ana.id}/role`, { role: 'admin' });
    expect(up.body).toMatchObject({ role: 'admin' });
    expect((await call(ana, 'GET', '/api/admin/users')).status).toBe(200);
    await call(admin, 'PUT', `/api/admin/users/${ana.id}/role`, { role: 'user' });
    expect((await call(ana, 'GET', '/api/admin/users')).status).toBe(404);
    const last = await call(admin, 'PUT', `/api/admin/users/${admin.id}/role`, { role: 'user' });
    expect(last.status).toBe(409);
    expect((await call(admin, 'GET', '/api/me')).body).toMatchObject({ role: 'admin' });
  });
});

describe('two admins at once', () => {
  it('can’t demote each other into having no admin', async () => {
    await call(admin, 'PUT', `/api/admin/users/${ana.id}/role`, { role: 'admin' });
    const anaAdmin = { ...ana, role: 'admin' as const };
    const results = await Promise.all([
      call(admin, 'PUT', `/api/admin/users/${ana.id}/role`, { role: 'user' }),
      call(anaAdmin, 'PUT', `/api/admin/users/${admin.id}/role`, { role: 'user' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    // Whichever demotion won, the one still an admin lists everyone.
    const still = results[0]?.status === 200 ? admin : anaAdmin;
    const users = (await call(still, 'GET', '/api/admin/users')).body?.users as { role: string }[];
    expect(users.filter((u) => u.role === 'admin')).toHaveLength(1);
  });
});

describe('deleting', () => {
  it('names what goes, then removes the account, its decks and its uploads only', async () => {
    const deck = await sharedDeck(ana);
    await call(ana, 'POST', '/api/decks', { name: 'Second' });
    const body = new Uint8Array([1]);
    await store.put(`uploads/${ana.id}/a/640.webp`, body, 'image/webp');
    await store.put(`uploads/${ana.id}/a/1280.webp`, body, 'image/webp');
    await store.put(`uploads/${ana.id}/b/640.webp`, body, 'image/webp');
    await store.put(`uploads/${ben.id}/c/640.webp`, body, 'image/webp');
    const bens = await sharedDeck(ben);

    const removal = await call(admin, 'GET', `/api/admin/users/${ana.id}/removal`);
    expect(removal.body).toEqual({ decks: 2, uploads: 2 });

    expect((await call(admin, 'DELETE', `/api/admin/users/${ana.id}`)).status).toBe(204);
    expect((await call(ana, 'GET', '/api/me')).status).toBe(401);
    expect((await app.request(`/d/${deck}`)).status).toBe(404);
    expect(db.all(sql`select id from decks where owner_id = ${ana.id}`)).toEqual([]);
    expect(await store.list(`uploads/${ana.id}`)).toEqual([]);
    expect(await store.list(`uploads/${ben.id}`)).toEqual([`uploads/${ben.id}/c/640.webp`]);
    expect((await app.request(`/d/${bens}`)).status).toBe(200);
    expect((await call(admin, 'DELETE', `/api/admin/users/${ana.id}`)).status).toBe(404);
  });

  it('never deletes the admin doing it', async () => {
    expect((await call(admin, 'DELETE', `/api/admin/users/${admin.id}`)).status).toBe(400);
    expect((await call(admin, 'GET', '/api/me')).status).toBe(200);
  });

  it('counts uploads, not the sizes stored of each', () => {
    expect(
      countUploads(['uploads/u/a/640.webp', 'uploads/u/a/2048.webp', 'uploads/u/b/640.webp']),
    ).toBe(2);
  });
});

describe('deleting one’s own account (M51)', () => {
  const remove = (who: Who, password?: string) =>
    call(who, 'POST', '/api/account/delete', { password });

  it('takes the password, the decks and the uploads, and nobody else’s', async () => {
    const deck = await sharedDeck(ana);
    const bens = await sharedDeck(ben);
    await store.put(`uploads/${ana.id}/a/640.webp`, new Uint8Array([1]), 'image/webp');
    await store.put(`uploads/${ben.id}/c/640.webp`, new Uint8Array([1]), 'image/webp');
    expect((await call(ana, 'GET', '/api/account/removal')).body).toEqual({
      decks: 1,
      uploads: 1,
      lastAdmin: false,
    });
    for (const wrong of [undefined, '', 'not the password']) {
      const res = await remove(ana, wrong);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: 'wrong-password' });
    }
    expect((await call(ana, 'GET', '/api/me')).status).toBe(200);

    expect((await remove(ana, PASSWORD)).status).toBe(204);
    expect((await call(ana, 'GET', '/api/me')).status).toBe(401);
    expect((await signIn('ana@example.com')).status).toBe(401);
    expect((await app.request(`/d/${deck}`)).status).toBe(404);
    expect(db.all(sql`select id from sessions where user_id = ${ana.id}`)).toEqual([]);
    expect(await store.list(`uploads/${ana.id}`)).toEqual([]);
    expect(await store.list(`uploads/${ben.id}`)).toHaveLength(1);
    expect((await app.request(`/d/${bens}`)).status).toBe(200);
  });

  it('refuses the only admin, and lets one of two go', async () => {
    expect((await call(admin, 'GET', '/api/account/removal')).body).toMatchObject({
      lastAdmin: true,
    });
    const refused = await remove(admin, PASSWORD);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'last-admin' });
    await call(admin, 'PUT', `/api/admin/users/${ana.id}/role`, { role: 'admin' });
    // Both at once: one goes, the other stays the admin.
    const both = await Promise.all([remove(admin, PASSWORD), remove(ana, PASSWORD)]);
    expect(both.map((r) => r.status).sort()).toEqual([204, 409]);
  });

  it('asks an account without a password for a sign-in from just now', async () => {
    db.run(sql`delete from accounts where user_id = ${ana.id}`);
    db.run(
      sql`update sessions set created_at = created_at - ${20 * 60_000} where user_id = ${ana.id}`,
    );
    const stale = await remove(ana);
    expect(stale.status).toBe(403);
    expect(stale.body).toMatchObject({ code: 'not-fresh' });
    db.run(
      sql`update sessions set created_at = created_at + ${20 * 60_000} where user_id = ${ana.id}`,
    );
    expect((await remove(ana)).status).toBe(204);
  });

  it('is never done by an access token', async () => {
    const made = await call(ana, 'POST', '/api/tokens', {
      name: 'A script',
      scope: 'write',
      expiresInDays: null,
    });
    expect(made.status).toBe(201);
    const res = await app.request('/api/account/delete', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${String(made.body?.secret)}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ password: PASSWORD }),
    });
    expect(res.status).toBe(403);
    expect((await call(ana, 'GET', '/api/me')).status).toBe(200);
  });
});

describe('password links', () => {
  it('lets an admin make a one-time link that sets a new password and signs out everywhere', async () => {
    const made = await call(admin, 'POST', `/api/admin/users/${ana.id}/password-link`);
    expect(made.status).toBe(201);
    const link = new URL(made.body?.link as string);
    expect(link.pathname).toBe('/app/reset-password');
    const token = link.searchParams.get('token') ?? '';
    expect(token.length).toBeGreaterThan(20);
    // Better Auth keeps only a hash of it.
    const rows = db.all<{ identifier: string }>(sql`select identifier from verifications`);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.identifier).not.toContain(token);

    const reset = await call(null, 'POST', '/api/auth/reset-password', {
      token,
      newPassword: 'a brand new password',
    });
    expect(reset.status).toBe(200);
    expect((await call(ana, 'GET', '/api/me')).status).toBe(401);
    expect((await signIn('ana@example.com')).status).toBe(401);
    expect((await signIn('ana@example.com', 'a brand new password')).status).toBe(200);
    const twice = await call(null, 'POST', '/api/auth/reset-password', {
      token,
      newPassword: 'yet another password',
    });
    expect(twice.status).toBe(400);
  });

  it('works for each of two admins making one for the same person at once', async () => {
    await call(admin, 'PUT', `/api/admin/users/${ben.id}/role`, { role: 'admin' });
    const benAdmin = { ...ben, role: 'admin' as const };
    const made = await Promise.all([
      call(admin, 'POST', `/api/admin/users/${ana.id}/password-link`),
      call(benAdmin, 'POST', `/api/admin/users/${ana.id}/password-link`),
    ]);
    expect(made.map((m) => m.status)).toEqual([201, 201]);
    const tokens = made.map((m) => new URL(m.body?.link as string).searchParams.get('token'));
    expect(tokens[0]).not.toBe(tokens[1]);
    const reset = await call(null, 'POST', '/api/auth/reset-password', {
      token: tokens[1],
      newPassword: 'a brand new password',
    });
    expect(reset.status).toBe(200);
  });

  it('can’t be asked for by mail when no mail is configured', async () => {
    const res = await call(null, 'POST', '/api/auth/request-password-reset', {
      email: 'ana@example.com',
    });
    expect(res.status).toBe(404);
    expect((await call(null, 'GET', '/api/instance')).body).toMatchObject({ mail: false });
  });

  it('comes by mail when mail is configured, saying the same whether the address exists', async () => {
    close();
    await people('multi-user', true);
    expect((await call(null, 'GET', '/api/instance')).body).toMatchObject({ mail: true });
    const known = await call(null, 'POST', '/api/auth/request-password-reset', {
      email: 'ana@example.com',
      redirectTo: 'https://evil.example.com',
    });
    const unknown = await call(null, 'POST', '/api/auth/request-password-reset', {
      email: 'nobody@example.com',
    });
    expect(known.status).toBe(200);
    expect(unknown.body).toEqual(known.body);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('ana@example.com');
    const link = /http:\/\/localhost:3000\/app\/reset-password\?token=\S+/.exec(
      sent[0]?.text ?? '',
    );
    expect(link).not.toBeNull();
    const token = new URL(link?.[0] ?? '').searchParams.get('token');
    // Whether the link still works is known before a new password is typed.
    const works = async (asked = token) =>
      (await call(null, 'POST', '/api/password-link', { token: asked })).body;
    expect(await works()).toEqual({ works: true });
    expect(await works('made up')).toEqual({ works: false });
    const reset = await call(null, 'POST', '/api/auth/reset-password', {
      token,
      newPassword: 'a brand new password',
    });
    expect(reset.status).toBe(200);
    expect(await works()).toEqual({ works: false });
  });
});

describe('your account', () => {
  it('records when someone signed in last', async () => {
    db.run(sql`update users set last_sign_in_at = null`);
    await signIn('ben@example.com');
    const users = (await call(admin, 'GET', '/api/admin/users')).body?.users as {
      email: string;
      lastSignInAt: string | null;
    }[];
    expect(users.find((u) => u.email === 'ben@example.com')?.lastSignInAt).not.toBeNull();
    expect(users.find((u) => u.email === 'ana@example.com')?.lastSignInAt).toBeNull();
  });

  it('changes the email with the current password, never to one that is taken', async () => {
    const wrong = await call(ana, 'PUT', '/api/account/email', {
      email: 'ana.new@example.com',
      password: 'not the password',
    });
    expect(wrong.status).toBe(400);
    const taken = await call(ana, 'PUT', '/api/account/email', {
      email: 'BEN@example.com',
      password: PASSWORD,
    });
    expect(taken.status).toBe(409);
    for (let i = 0; i < 10; i++) {
      await call(ana, 'PUT', '/api/account/email', { email: 'x@example.com', password: 'wrong' });
    }
    const limited = await call(ana, 'PUT', '/api/account/email', {
      email: 'x@example.com',
      password: PASSWORD,
    });
    expect(limited.status).toBe(429);
    close();
    await people();
    const ok = await call(ana, 'PUT', '/api/account/email', {
      email: 'Ana.New@example.com',
      password: PASSWORD,
    });
    expect(ok.body).toMatchObject({ email: 'ana.new@example.com' });
    expect((await call(ana, 'GET', '/api/me')).body).toMatchObject({
      email: 'ana.new@example.com',
    });
    expect((await signIn('ana.new@example.com')).status).toBe(200);
    // A dozen password checks at scrypt's 1.0 cost (M46).
  }, 20_000);

  it('changes the name and password, and signs out other devices', async () => {
    expect((await call(ana, 'POST', '/api/auth/update-user', { name: 'Ana Lund' })).status).toBe(
      200,
    );
    expect((await call(ana, 'GET', '/api/me')).body).toMatchObject({ name: 'Ana Lund' });
    // A role can't be set this way.
    await call(ana, 'POST', '/api/auth/update-user', { role: 'admin' });
    expect((await call(ana, 'GET', '/api/me')).body).toMatchObject({ role: 'user' });

    const other = sessionCookie(await signIn('ana@example.com'));
    const changed = await call(ana, 'POST', '/api/auth/change-password', {
      currentPassword: PASSWORD,
      newPassword: 'a brand new password',
      revokeOtherSessions: true,
    });
    expect(changed.status).toBe(200);
    expect((await call(other, 'GET', '/api/me')).status).toBe(401);
    const current = sessionCookie(changed.res);

    const third = sessionCookie(await signIn('ana@example.com', 'a brand new password'));
    const sessions = await call(current, 'GET', '/api/auth/list-sessions');
    expect((sessions.body as unknown as unknown[]).length).toBe(2);
    expect((await call(current, 'POST', '/api/auth/revoke-other-sessions', {})).status).toBe(200);
    expect((await call(third, 'GET', '/api/me')).status).toBe(401);
    expect((await call(current, 'GET', '/api/me')).status).toBe(200);
  });
});

describe('the server’s commands (M46)', () => {
  const run = async (...args: string[]) => {
    const lines: string[] = [];
    const code = await runCommand(args, db, (line) => lines.push(line), new Date());
    return { code, out: lines.join('\n') };
  };

  it('reset a forgotten password from the command line, ending every session', async () => {
    const { code, out } = await run('reset-password', 'ANA@example.com');
    expect(code).toBe(0);
    const password = /is now: (\S+)/.exec(out)?.[1] ?? '';
    expect(password).toHaveLength(24);
    expect((await call(ana, 'GET', '/api/me')).status).toBe(401);
    expect((await signIn('ana@example.com')).status).toBe(401);
    expect((await signIn('ana@example.com', password)).status).toBe(200);
    // Ben is untouched.
    expect((await call(ben, 'GET', '/api/me')).status).toBe(200);
  });

  it('clear a lost second step, and say when there was none', async () => {
    db.run(
      sql`insert into two_factors (id, user_id, secret, backup_codes) values ('tf', ${ana.id}, 's', 'c')`,
    );
    db.run(sql`update users set two_factor_enabled = 1 where id = ${ana.id}`);
    const cleared = await run('clear-second-step', 'ana@example.com');
    expect(cleared).toMatchObject({ code: 0 });
    expect(cleared.out).toContain('Cleared the authenticator app from ana@example.com');
    expect(secondStepOf(db, ana.id)).toEqual({ app: false, passkeys: 0 });
    expect((await run('clear-second-step', 'ana@example.com')).out).toContain(
      'had no second step to clear',
    );
  });

  it('refuse an unknown address or a mistyped command', async () => {
    expect((await run('reset-password', 'nobody@example.com')).code).toBe(1);
    expect((await run('reset-pasword', 'ana@example.com')).code).toBe(2);
    expect((await run('reset-password')).out).toContain('Usage:');
    expect((await signIn('ana@example.com')).status).toBe(200);
  });
});

describe('changing one’s email with mail (M46)', () => {
  beforeEach(async () => {
    close();
    await people('multi-user', true);
    sent.length = 0;
  });

  it('keeps the old address until a link sent to the new one is opened', async () => {
    // An address never confirmed before is confirmed by the link to the new one.
    db.run(sql`update users set email_verified = 0 where id = ${ana.id}`);
    const asked = await call(ana, 'PUT', '/api/account/email', {
      email: 'ana.new@example.com',
      password: PASSWORD,
    });
    expect(asked.status).toBe(202);
    expect(asked.body).toMatchObject({
      email: 'ana@example.com',
      pendingEmail: 'ana.new@example.com',
    });
    expect((await call(ana, 'GET', '/api/me')).body).toMatchObject({ email: 'ana@example.com' });
    const mail = sent.find((m) => m.to === 'ana.new@example.com');
    expect(mail?.subject).toBe('Confirm your new email for Daymark');
    const link = new URL(/https?:\/\/\S+/.exec(mail?.text ?? '')?.[0] ?? '');

    const opened = await app.request(`${link.pathname}${link.search}`, {
      headers: { cookie: ana.cookie, origin: BASE.origin },
    });
    expect(opened.status).toBe(302);
    expect(opened.headers.get('location')).toBe('/app/account?email=changed');
    expect((await signIn('ana.new@example.com')).status).toBe(200);
    expect((await signIn('ana@example.com')).status).toBe(401);
    const row = db.get<{ v: number }>(
      sql`select email_verified as v from users where id = ${ana.id}`,
    );
    expect(row?.v).toBe(1);
  });

  it('leads back to Your account, saying why, when the link no longer applies', async () => {
    const ask = async (email: string) => {
      await call(ana, 'PUT', '/api/account/email', { email, password: PASSWORD });
      const mail = sent.findLast((m) => m.to === email);
      const link = new URL(/https?:\/\/\S+/.exec(mail?.text ?? '')?.[0] ?? '');
      return async () => {
        const res = await app.request(`${link.pathname}${link.search}`, {
          headers: { cookie: ana.cookie, origin: BASE.origin },
        });
        return `${String(res.status)} ${res.headers.get('location') ?? ''}`;
      };
    };
    const first = await ask('ana.new@example.com');
    const second = await ask('ana.two@example.com');
    // Someone else took the first address before its link was opened.
    db.run(sql`update users set email = 'ana.new@example.com' where email = 'cy@example.com'`);
    expect(await first()).toBe('302 /app/account?email=changed&error=EMAIL_TAKEN');
    expect(await second()).toBe('302 /app/account?email=changed');
    expect(await second()).toBe('302 /app/account?email=changed&error=INVALID_TOKEN');
  });

  it('mails a new address three times an hour at most', async () => {
    for (const n of [1, 2, 3]) {
      const res = await call(ana, 'PUT', '/api/account/email', {
        email: `ana${String(n)}@example.com`,
        password: PASSWORD,
      });
      expect(res.status).toBe(202);
    }
    const fourth = await call(ana, 'PUT', '/api/account/email', {
      email: 'ana4@example.com',
      password: PASSWORD,
    });
    expect(fourth.status).toBe(429);
    expect(sent.filter((m) => m.subject.startsWith('Confirm your new email'))).toHaveLength(3);
  }, 20_000);

  it('says of three addresses an hour whether they are taken, and no more', async () => {
    await call(admin, 'PATCH', '/api/settings', { signUpDomains: ['example.com'] });
    const change = async (email: string) =>
      (await call(ana, 'PUT', '/api/account/email', { email, password: PASSWORD })).status;
    // An address from the wrong domain tells nothing about accounts, so it isn't counted.
    for (let i = 0; i < 4; i++) expect(await change('ana@elsewhere.test')).toBe(400);
    for (let i = 0; i < 3; i++) expect(await change('cy@example.com')).toBe(409);
    expect(await change('cy@example.com')).toBe(429);
    expect(await change('free@example.com')).toBe(429);
  }, 20_000);

  it('never changes it through Better Auth’s own route, which asks for no password', async () => {
    const res = await app.request('/api/auth/change-email', {
      method: 'POST',
      headers: { cookie: ana.cookie, origin: BASE.origin, 'content-type': 'application/json' },
      body: JSON.stringify({ newEmail: 'mallory@example.com' }),
    });
    expect(res.status).toBe(404);
    expect(sent).toEqual([]);
  });

  it('holds everyone but admins to the instance’s email domains', async () => {
    await call(admin, 'PATCH', '/api/settings', { signUpDomains: ['example.com'] });
    const outside = await call(ana, 'PUT', '/api/account/email', {
      email: 'ana@elsewhere.test',
      password: PASSWORD,
    });
    expect(outside).toMatchObject({ status: 400, body: { code: 'domain' } });
    const inside = await call(ana, 'PUT', '/api/account/email', {
      email: 'ana2@example.com',
      password: PASSWORD,
    });
    expect(inside.status).toBe(202);
    const mine = await call(admin, 'PUT', '/api/account/email', {
      email: 'cy@elsewhere.test',
      password: PASSWORD,
    });
    expect(mine.status).toBe(202);
  });
});

// Tests for second steps at sign-in: authenticator codes, requiring one, and admins' password
// links.
import { createHmac } from 'node:crypto';

import { getUser, secondStepOf, type Db, type User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from './app';
import { createAuth, recoveryCodeHasher, type Auth } from './auth';
import { joining } from './test-accounts';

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

/** The six digits an authenticator app shows for a secret now (RFC 6238, SHA-1, 30 s). */
function totp(uri: string, at = Date.now()): string {
  const secret = new URL(uri).searchParams.get('secret') ?? '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secret.replace(/=+$/, '')) {
    bits += alphabet.indexOf(char.toUpperCase()).toString(2).padStart(5, '0');
  }
  const key = Buffer.from(bits.match(/.{8}/g)?.map((b) => parseInt(b, 2)) ?? []);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0xf;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

function cookies(res: Response): string[] {
  return res.headers.getSetCookie().map((c) => c.split(';')[0] ?? '');
}
function sessionCookie(res: Response): string | null {
  return cookies(res).find((c) => /^daymark\.session_token=./.test(c)) ?? null;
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

const signIn = (email: string, password = PASSWORD) =>
  call(null, 'POST', '/api/auth/sign-in/email', { email, password });

async function signUp(email: string, name: string): Promise<Who> {
  const via = await joining(auth, db, email, name, PASSWORD);
  const res = await call(null, 'POST', via.path, via.json);
  const cookie = sessionCookie(res.res) ?? '';
  const me = (await call(cookie, 'GET', '/api/me')).body as User;
  return { ...me, cookie };
}

/** Turns on the authenticator app for someone, as the account screen does. */
async function addApp(who: Who) {
  const enabled = await call(who, 'POST', '/api/auth/two-factor/enable', { password: PASSWORD });
  expect(enabled.status).toBe(200);
  const { totpURI, backupCodes } = enabled.body as { totpURI: string; backupCodes: string[] };
  const verified = await call(who, 'POST', '/api/auth/two-factor/verify-totp', {
    code: totp(totpURI),
  });
  expect(verified.status).toBe(200);
  // Turning it on starts a new session in place of the old one.
  who.cookie = sessionCookie(verified.res) ?? who.cookie;
  return { uri: totpURI, codes: backupCodes };
}

/** Signs in with a password and then a code, as the sign-in screen does. */
async function signInWithCode(email: string, path: string, code: string) {
  const first = await signIn(email);
  expect(first.body).toMatchObject({ twoFactorRedirect: true });
  expect(sessionCookie(first.res)).toBeNull();
  const pending = cookies(first.res).find((c) => c.startsWith('daymark.two_factor=')) ?? '';
  return call(pending, 'POST', `/api/auth/two-factor/${path}`, { code });
}

beforeEach(async () => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user', rateLimit: false });
  app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user' });
  admin = await signUp('cy@example.com', 'Cy');
  ana = await signUp('ana@example.com', 'Ana');
});
afterEach(() => close());

describe('a code from an authenticator app', () => {
  it('counts as signed in only after the code', async () => {
    const { uri } = await addApp(ana);
    const last = () =>
      db.get<{ at: number | null }>(
        sql`select last_sign_in_at as at from users where email = 'ana@example.com'`,
      )?.at;
    db.run(sql`update users set last_sign_in_at = null`);
    await signInWithCode('ana@example.com', 'verify-totp', '000000');
    expect(last()).toBeNull();
    await signInWithCode('ana@example.com', 'verify-totp', totp(uri));
    expect(last()).toBeGreaterThan(0);
  });

  it('counts as signed in with the password alone on a device that is trusted', async () => {
    const { uri } = await addApp(ana);
    const first = await signIn('ana@example.com');
    const pending = cookies(first.res).find((c) => c.startsWith('daymark.two_factor=')) ?? '';
    const code = { code: totp(uri), trustDevice: true };
    const done = await call(pending, 'POST', '/api/auth/two-factor/verify-totp', code);
    const trusted = cookies(done.res).find((c) => c.startsWith('daymark.trust_device=')) ?? '';
    db.run(sql`update users set last_sign_in_at = null`);
    const again = await call(trusted, 'POST', '/api/auth/sign-in/email', {
      email: 'ana@example.com',
      password: PASSWORD,
    });
    expect(sessionCookie(again.res)).not.toBeNull();
    expect(
      db.get<{ at: number | null }>(
        sql`select last_sign_in_at as at from users where email = 'ana@example.com'`,
      )?.at,
    ).toBeGreaterThan(0);
  });

  it('asks for the code after the password, and keeps the app’s secret encrypted', async () => {
    const { uri, codes } = await addApp(ana);
    expect(uri).toMatch(/^otpauth:\/\/totp\/Daymark%20\(localhost\):ana%40example\.com\?/);
    expect(codes).toHaveLength(10);
    for (const code of codes) expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);

    const row = db.get<{ secret: string; backup_codes: string }>(
      sql`select secret, backup_codes from two_factors`,
    );
    const plain = new URL(uri).searchParams.get('secret') ?? '';
    expect(row?.secret).not.toContain(plain);
    // Only keyed hashes of the recovery codes are stored.
    const stored = JSON.parse(row?.backup_codes ?? '[]') as string[];
    expect(stored).toHaveLength(10);
    for (const code of codes) {
      expect(row?.backup_codes).not.toContain(code);
      expect(row?.backup_codes).not.toContain(code.replace('-', ''));
    }
    expect(stored[0]).toBe(await recoveryCodeHasher(SECRET)(codes[0] ?? ''));

    expect((await signInWithCode('ana@example.com', 'verify-totp', '000000')).status).toBe(401);
    const res = await signInWithCode('ana@example.com', 'verify-totp', totp(uri));
    expect(res.status).toBe(200);
    const cookie = sessionCookie(res.res) ?? '';
    expect((await call(cookie, 'GET', '/api/me')).body).toMatchObject({
      email: 'ana@example.com',
      secondStepNeeded: false,
    });
    expect((await call(cookie, 'GET', '/api/account/sign-in')).body).toEqual({
      password: true,
      providers: [],
      emailConfirmed: true,
      app: true,
      recoveryCodesLeft: 10,
      passkeys: [],
    });
  });

  it('takes each recovery code once, however it is typed', async () => {
    const { codes } = await addApp(ana);
    const typed = ` ${(codes[3] ?? '').toUpperCase().replace('-', ' ')} `;
    const res = await signInWithCode('ana@example.com', 'verify-backup-code', typed);
    expect(res.status).toBe(200);
    const cookie = sessionCookie(res.res) ?? '';
    expect((await call(cookie, 'GET', '/api/account/sign-in')).body).toMatchObject({
      recoveryCodesLeft: 9,
    });
    const again = await signInWithCode('ana@example.com', 'verify-backup-code', codes[3] ?? '');
    expect(again.status).toBe(401);
    expect(
      (await signInWithCode('ana@example.com', 'verify-backup-code', 'not a code')).status,
    ).toBe(401);
  });

  it('makes new recovery codes, stored hashed too', async () => {
    const { codes } = await addApp(ana);
    const fresh = await call(ana, 'POST', '/api/auth/two-factor/generate-backup-codes', {
      password: PASSWORD,
    });
    expect(fresh.status).toBe(200);
    const next = (fresh.body as { backupCodes: string[] }).backupCodes;
    const row = db.get<{ backup_codes: string }>(sql`select backup_codes from two_factors`);
    for (const code of next) expect(row?.backup_codes).not.toContain(code);
    expect(
      (await signInWithCode('ana@example.com', 'verify-backup-code', codes[0] ?? '')).status,
    ).toBe(401);
    expect(
      (await signInWithCode('ana@example.com', 'verify-backup-code', next[0] ?? '')).status,
    ).toBe(200);
  });

  it('never writes a code or a secret to the log', async () => {
    const logged: unknown[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(...args);
      }),
    );
    try {
      const { uri, codes } = await addApp(ana);
      await signInWithCode('ana@example.com', 'verify-backup-code', 'wrong-code1');
      await signInWithCode('ana@example.com', 'verify-backup-code', codes[0] ?? '');
      const text = JSON.stringify(logged);
      expect(text).not.toContain(new URL(uri).searchParams.get('secret') ?? '');
      for (const code of codes) expect(text).not.toContain(code);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe('requiring a second step', () => {
  it('keeps open sessions working and asks at the next sign-in', async () => {
    expect((await call(admin, 'PATCH', '/api/settings', { secondStep: 'everyone' })).status).toBe(
      200,
    );
    // Signed in before the change: nobody is stopped mid-session.
    expect((await call(ana, 'GET', '/api/decks')).status).toBe(200);
    expect((await call(admin, 'GET', '/api/decks')).status).toBe(200);

    const fresh = sessionCookie((await signIn('ana@example.com')).res) ?? '';
    expect((await call(fresh, 'GET', '/api/me')).body).toMatchObject({ secondStepNeeded: true });
    const blocked = await call(fresh, 'GET', '/api/decks');
    expect(blocked.status).toBe(403);
    expect(blocked.body).toMatchObject({ code: 'second-step' });
    expect((await call(fresh, 'GET', '/api/tokens')).status).toBe(403);
    expect((await call(fresh, 'GET', '/api/account/sign-in')).status).toBe(200);

    // Adding the app in that session lets it through.
    const owing: Who = { ...ana, cookie: fresh };
    await addApp(owing);
    expect((await call(owing, 'GET', '/api/decks')).status).toBe(200);
    expect((await call(owing, 'GET', '/api/me')).body).toMatchObject({ secondStepNeeded: false });
  });

  it('lets a password alone add no step to an account that has a passkey', async () => {
    db.run(sql`insert into passkeys (id, public_key, user_id, credential_id, counter, device_type,
      backed_up) values ('p1', 'pk', ${ana.id}, 'cred', 0, 'singleDevice', 0)`);
    await call(admin, 'PATCH', '/api/settings', { secondStep: 'everyone' });
    const fresh = sessionCookie((await signIn('ana@example.com')).res) ?? '';
    expect((await call(fresh, 'GET', '/api/decks')).status).toBe(403);
    const options = await call(fresh, 'GET', '/api/auth/passkey/generate-register-options');
    expect(options.status).toBe(403);
    const enable = await call(fresh, 'POST', '/api/auth/two-factor/enable', { password: PASSWORD });
    expect(enable.status).toBe(403);
    // Someone with no passkey still adds one, and a session that passed may add more.
    const cy = sessionCookie((await signIn('cy@example.com')).res) ?? '';
    expect((await call(cy, 'GET', '/api/auth/passkey/generate-register-options')).status).toBe(200);
    expect((await call(ana, 'GET', '/api/auth/passkey/generate-register-options')).status).toBe(
      200,
    );
  });

  it('lets a password alone change nothing at Better Auth while a step is owed', async () => {
    db.run(sql`insert into passkeys (id, public_key, user_id, credential_id, counter, device_type,
      backed_up) values ('p1', 'pk', ${ana.id}, 'cred', 0, 'singleDevice', 0)`);
    await call(admin, 'PATCH', '/api/settings', { secondStep: 'everyone' });
    const fresh = sessionCookie((await signIn('ana@example.com')).res) ?? '';
    // Removing the passkey first would make room for the caller's own app: refused.
    const removed = await call(fresh, 'POST', '/api/auth/passkey/delete-passkey', { id: 'p1' });
    expect(removed.status).toBe(403);
    expect(removed.body).toMatchObject({ code: 'second-step' });
    expect(secondStepOf(db, ana.id).passkeys).toBe(1);
    const enable = await call(fresh, 'POST', '/api/auth/two-factor/enable', { password: PASSWORD });
    expect(enable.status).toBe(403);
    for (const [method, path, json] of [
      ['POST', '/api/auth/update-user', { name: 'Someone else' }],
      [
        'POST',
        '/api/auth/change-password',
        { currentPassword: PASSWORD, newPassword: 'x'.repeat(12) },
      ],
      ['POST', '/api/auth/delete-user', {}],
      ['GET', '/api/auth/list-sessions', undefined],
      ['POST', '/api/auth/revoke-other-sessions', {}],
    ] as const) {
      expect((await call(fresh, method, path, json)).status, path).toBe(403);
    }
    expect(getUser(db, ana.id)?.name).toBe('Ana');
    // Signing out still works, and a session that passed is not held back.
    expect((await call(ana, 'POST', '/api/auth/update-user', { name: 'Ana B' })).status).toBe(200);
    expect((await call(fresh, 'POST', '/api/auth/sign-out', {})).status).toBe(200);
  });

  it('asks admins alone when set to admins', async () => {
    await call(admin, 'PATCH', '/api/settings', { secondStep: 'admins' });
    const anaFresh = sessionCookie((await signIn('ana@example.com')).res) ?? '';
    expect((await call(anaFresh, 'GET', '/api/decks')).status).toBe(200);
    const cyFresh = sessionCookie((await signIn('cy@example.com')).res) ?? '';
    expect((await call(cyFresh, 'GET', '/api/decks')).status).toBe(403);
  });

  it('treats a session owing a second step as a visitor on deck pages', async () => {
    const deck = (await call(ana, 'POST', '/api/decks', { name: 'Winter' })).body as { id: string };
    expect((await app.request(`/d/${deck.id}`, { headers: { cookie: ana.cookie } })).status).toBe(
      200,
    );
    await call(admin, 'PATCH', '/api/settings', { secondStep: 'everyone' });
    const fresh = sessionCookie((await signIn('ana@example.com')).res) ?? '';
    expect((await app.request(`/d/${deck.id}`, { headers: { cookie: fresh } })).status).toBe(404);
  });

  it('lets only admins change it', async () => {
    expect((await call(ana, 'PATCH', '/api/settings', { secondStep: 'everyone' })).status).toBe(
      403,
    );
  });
});

describe('an admin’s password link', () => {
  it('turns off a lost second step and says what it cleared', async () => {
    await addApp(ana);
    expect((await call(admin, 'GET', '/api/admin/users')).body?.users).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          email: 'ana@example.com',
          secondStep: { app: true, passkeys: 0 },
        }),
      ]),
    );
    const made = await call(admin, 'POST', `/api/admin/users/${ana.id}/password-link`);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ cleared: { app: true, passkeys: 0 } });
    expect(db.get<{ n: number }>(sql`select count(*) as n from two_factors`)?.n).toBe(0);

    // The password alone signs in again.
    const res = await signIn('ana@example.com');
    expect(res.body).not.toHaveProperty('twoFactorRedirect');
    expect(sessionCookie(res.res)).not.toBeNull();
  });

  it('leaves an admin’s own second step alone', async () => {
    await addApp(admin);
    const made = await call(admin, 'POST', `/api/admin/users/${admin.id}/password-link`);
    expect(made.body).toMatchObject({ cleared: null });
    expect(db.get<{ n: number }>(sql`select count(*) as n from two_factors`)?.n).toBe(1);
  });
});

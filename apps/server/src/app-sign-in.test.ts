// Tests for signing in to the Android app (M49): the one-time code, PKCE, and the token's end.
import { createHash } from 'node:crypto';

import { EXPORT_FORMAT, EXPORT_VERSION, zip, type ApiToken, type MemberDeck } from '@daymark/core';
import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { APP_CODE_MS } from './app-sign-in';
import { createAuth, makePasswordLink, type Auth } from './auth';
import { joining } from './test-accounts';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
const VERIFIER = 'v'.repeat(64);
const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');
const DAY = 86_400_000;

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let admin: Who;
let ana: Who;
let clock = Date.now();

async function call(
  path: string,
  init: { method?: string; json?: unknown; as?: Who; token?: string; origin?: string } = {},
) {
  const headers: Record<string, string> = {};
  // The app sends no Origin; a page always does.
  if (init.as) headers.origin = BASE.origin;
  if (init.origin) headers.origin = init.origin;
  if (init.as) headers.cookie = init.as.cookie;
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  const res = await app.request(path, {
    method: init.method ?? 'GET',
    headers,
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as never, res };
}

const sessionCookie = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .find((c) => /^daymark\.session_token=./.test(c)) ?? '';

async function signUp(email: string, name: string): Promise<Who> {
  const via = await joining(auth, db, email, name, PASSWORD);
  const { res } = await call(via.path, {
    method: 'POST',
    json: via.json,
    origin: BASE.origin,
  });
  const cookie = sessionCookie(res);
  const me = (await call('/api/me', { as: { cookie } as Who })).body as User;
  return { ...me, cookie };
}

async function codeFor(as: Who, challenge = challengeOf(VERIFIER)): Promise<string> {
  const { status, body, res } = await call('/api/app/authorize', {
    method: 'POST',
    as,
    json: { challenge },
  });
  expect(status).toBe(201);
  expect(res.headers.get('cache-control')).toBe('no-store');
  return (body as { code: string }).code;
}

const swap = (code: string, verifier = VERIFIER, device = 'Pixel 8') =>
  call('/api/app/token', { method: 'POST', json: { code, verifier, device } });

async function appToken(as: Who): Promise<string> {
  const { status, body } = await swap(await codeFor(as));
  expect(status).toBe(201);
  return (body as { token: string }).token;
}

beforeEach(async () => {
  clock = Date.now();
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user', rateLimit: false });
  app = createApp({
    db,
    auth,
    baseUrl: BASE,
    mode: 'multi-user',
    secret: SECRET,
    now: () => clock,
  });
  admin = await signUp('cy@example.com', 'Cy');
  ana = await signUp('ana@example.com', 'Ana');
});
afterEach(() => close());

describe('the one-time code', () => {
  it('swaps once for a token that reads and changes the person’s decks', async () => {
    expect((await call('/api/instance')).body).toMatchObject({ appSignIn: true });
    const code = await codeFor(ana);
    const { status, body } = await swap(code);
    expect(status).toBe(201);
    const { token, user } = body as { token: string; user: User };
    expect(token).toMatch(/^dmk_/);
    expect(user).toEqual({ id: ana.id, name: 'Ana', email: 'ana@example.com' });

    const made = await call('/api/decks', { method: 'POST', token, json: { name: 'Lisbon' } });
    expect(made.status).toBe(201);
    expect((await call('/api/decks', { token })).body).toHaveLength(1);
    // Someone else's deck stays a missing one.
    const deck = (made.body as { id: string }).id;
    expect((await call(`/api/decks/${deck}`, { token: await appToken(admin) })).status).toBe(404);

    expect((await swap(code)).status).toBe(400);
  });

  it('gives only one token when the same code arrives twice at once', async () => {
    const code = await codeFor(ana);
    const answers = await Promise.all([swap(code), swap(code), swap(code)]);
    expect(answers.map((a) => a.status).sort()).toEqual([201, 400, 400]);
  });

  it('is bound to the verifier, and a wrong one uses it up', async () => {
    const code = await codeFor(ana);
    expect((await swap(code, 'w'.repeat(64))).status).toBe(400);
    expect((await swap(code)).status).toBe(400);
  });

  it('runs out after five minutes', async () => {
    const code = await codeFor(ana);
    clock += APP_CODE_MS;
    expect((await swap(code)).status).toBe(400);
  });

  it('is made only for a signed-in page of this Daymark', async () => {
    const json = { challenge: challengeOf(VERIFIER) };
    const ask = (init: Parameters<typeof call>[1]) =>
      call('/api/app/authorize', { method: 'POST', json, ...init });
    expect((await ask({})).status).toBe(401);
    expect((await ask({ as: ana, origin: 'https://evil.example' })).status).toBe(403);
    // Neither a personal token nor the app's own can sign another phone in.
    const token = await appToken(ana);
    expect((await ask({ token })).status).toBe(403);
    expect((await call('/api/app/authorize', { method: 'POST', as: ana, json: {} })).status).toBe(
      400,
    );
  });

  it('is refused to a session that owes a second step', async () => {
    await call('/api/settings', { method: 'PATCH', as: admin, json: { secondStep: 'everyone' } });
    const { res } = await call('/api/auth/sign-in/email', {
      method: 'POST',
      origin: BASE.origin,
      json: { email: 'ana@example.com', password: PASSWORD },
    });
    const { status } = await call('/api/app/authorize', {
      method: 'POST',
      as: { ...ana, cookie: sessionCookie(res) },
      json: { challenge: challengeOf(VERIFIER) },
    });
    expect(status).toBe(403);
  });

  it('is stored, like the token, only as a hash', async () => {
    const code = await codeFor(ana);
    expect(JSON.stringify(db.all(sql`select * from app_codes`))).not.toContain(code);
    const { body } = await swap(code);
    const { token } = body as { token: string };
    expect(JSON.stringify(db.all(sql`select * from api_tokens`))).not.toContain(token);
    expect(db.all(sql`select * from app_codes`)).toEqual([]);
  });

  it('is worth nothing once its person is disabled', async () => {
    const code = await codeFor(ana);
    const disabled = await call(`/api/admin/users/${ana.id}/disable`, {
      method: 'POST',
      as: admin,
    });
    expect(disabled.status).toBe(200);
    expect((await swap(code)).status).toBe(400);
  });
});

describe('the app’s token', () => {
  it('has an ordinary person’s rights, never an admin’s or the account’s', async () => {
    const token = await appToken(admin);
    expect((await call('/api/me', { token })).body).toMatchObject({ role: 'user' });
    for (const path of ['/api/admin/users', '/api/tokens', '/api/account/sign-in']) {
      expect((await call(path, { token })).status).toBeGreaterThanOrEqual(400);
    }
    expect(
      (await call('/api/settings', { method: 'PATCH', token, json: { mcp: true } })).status,
    ).toBe(403);
  });

  it('moves a deck made on the phone to the account, as an export (M53)', async () => {
    const token = await appToken(ana);
    const doc = {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: '2026-12-21T12:00:00.000Z',
      deck: {
        name: 'Mira turns seven',
        slug: null,
        enabled: true,
        showOnDashboard: true,
        access: 'private',
        order: 'manual',
        theme: { preset: 'party' },
        events: [
          {
            localDateTime: '2027-01-02T15:00',
            timeZone: 'Europe/Copenhagen',
            headline: 'The birthday party',
            visible: true,
            images: [],
          },
        ],
      },
    };
    // As the app sends it: the token, no Origin and no cookie.
    const res = await app.request('/api/decks/import', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/zip' },
      body: zip([{ name: 'deck.json', data: new TextEncoder().encode(JSON.stringify(doc)) }]),
    });
    expect(res.status).toBe(201);
    const deck = (await res.json()) as MemberDeck;
    expect(deck).toMatchObject({
      name: 'Mira turns seven',
      order: 'manual',
      events: [{ headline: 'The birthday party' }],
      membership: { role: 'owner' },
    });
  });

  it('reads how much room its person has left, and keeps an admin free of limits', async () => {
    await call('/api/settings', {
      method: 'PATCH',
      as: admin,
      json: { quotas: { storageMb: 30, decks: 1, photos: null, videos: null } },
    });
    const anas = await appToken(ana);
    const admins = await appToken(admin);
    expect((await call('/api/account/usage', { token: anas })).body).toMatchObject({
      usage: { decks: 0 },
      quotas: { storageMb: 30 },
    });
    expect((await call('/api/account/usage', { token: admins })).body).toMatchObject({
      quotas: { storageMb: null, decks: null },
    });
    const deck = (token: string) =>
      call('/api/decks', { method: 'POST', token, json: { name: 'Winter' } });
    expect([(await deck(admins)).status, (await deck(admins)).status]).toEqual([201, 201]);
    expect([(await deck(anas)).status, (await deck(anas)).status]).toEqual([201, 403]);
    // Nothing else under the account, and nothing but reading.
    expect((await call('/api/account/removal', { token: anas })).status).toBe(403);
    expect((await call('/api/account/usage', { method: 'POST', token: anas })).status).toBe(403);
  });

  it('is listed under Access tokens by the phone’s name, and can be signed out there', async () => {
    const token = await appToken(ana);
    const list = (await call('/api/tokens', { as: ana })).body as ApiToken[];
    expect(list).toMatchObject([{ name: 'Android app · Pixel 8', app: true }]);
    await call(`/api/tokens/${list[0]?.id ?? ''}`, { method: 'DELETE', as: ana });
    expect((await call('/api/decks', { token })).status).toBe(401);
  });

  it('ends on the server when the app signs out, and no other token does', async () => {
    const token = await appToken(ana);
    const other = await appToken(ana);
    const out = () => call('/api/app/session', { method: 'DELETE', token });
    expect((await out()).status).toBe(204);
    expect((await call('/api/decks', { token })).status).toBe(401);
    expect((await out()).status).toBe(401);
    expect((await call('/api/decks', { token: other })).status).toBe(200);

    const made = await call('/api/tokens', {
      method: 'POST',
      as: ana,
      json: { name: 'Script', scope: 'write', expiresInDays: null },
    });
    const { secret } = made.body as { secret: string };
    expect((await call('/api/app/session', { method: 'DELETE', token: secret })).status).toBe(401);
    expect((await call('/api/decks', { token: secret })).status).toBe(200);
  });

  it('lasts ninety days unused, and longer while the app is used', async () => {
    const token = await appToken(ana);
    clock += 80 * DAY;
    expect((await call('/api/decks', { token })).status).toBe(200);
    clock += 80 * DAY;
    expect((await call('/api/decks', { token })).status).toBe(200);
    clock += 91 * DAY;
    expect((await call('/api/decks', { token })).status).toBe(401);
  });

  it('ends with a new password, and when someone signs out everywhere else', async () => {
    const first = await appToken(ana);
    const link = new URL(await makePasswordLink(auth, BASE, ana.id));
    const reset = await call('/api/auth/reset-password', {
      method: 'POST',
      origin: BASE.origin,
      json: { newPassword: 'another horse battery', token: link.searchParams.get('token') },
    });
    expect(reset.status).toBe(200);
    expect((await call('/api/decks', { token: first })).status).toBe(401);

    const mine = await appToken(admin);
    const change = (currentPassword: string, newPassword: string, revokeOtherSessions: boolean) =>
      call('/api/auth/change-password', {
        method: 'POST',
        as: admin,
        json: { currentPassword, newPassword, revokeOtherSessions },
      });
    expect((await change('not the password', 'third horse battery', true)).status).toBe(400);
    expect((await change(PASSWORD, 'third horse battery', false)).status).toBe(200);
    expect((await call('/api/decks', { token: mine })).status).toBe(200);
    const others = await call('/api/auth/revoke-other-sessions', {
      method: 'POST',
      as: admin,
      json: {},
    });
    expect(others.status).toBe(200);
    expect((await call('/api/decks', { token: mine })).status).toBe(401);

    const again = await appToken(admin);
    expect((await change('third horse battery', 'fourth horse battery', true)).status).toBe(200);
    expect((await call('/api/decks', { token: again })).status).toBe(401);
  });

  it('keeps the twenty phones used last', async () => {
    const tokens: string[] = [];
    for (let i = 0; i < 21; i++) {
      clock += 60_000;
      tokens.push(await appToken(ana));
    }
    expect((await call('/api/decks', { token: tokens[0] ?? '' })).status).toBe(401);
    expect((await call('/api/decks', { token: tokens[1] ?? '' })).status).toBe(200);
  });
});

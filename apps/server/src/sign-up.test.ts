// M35: confirmed sign-up, its bot guard, approval and the domain list; sign-in links; Google,
// Facebook and GitHub (GitHub stands in for all three, its servers answered here); and how each
// keeps to the second step (M31).
import { createHmac } from 'node:crypto';

import { UNCONFIRMED_MS, getSettings, sweepUnconfirmed, type Db, type User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from './app';
import { createAuth, isLastAdmin, type Auth } from './auth';
import { MIN_FORM_MS } from './join';
import type { Mail } from './mail';
import { INVITE_MAILS_A_DAY } from './members';
import { LINK_MAILS_A_DAY } from './people';
import { joining } from './test-accounts';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let sent: Mail[];
/** The mail server is down. */
let mailDown: boolean;
let mailHeld: Promise<void> | null;
let clock: number;
let admin: Who;
/** Starts the server again on the same database: whatever it kept in memory is gone. */
let restart: () => void;

/** What GitHub says about whoever signs in there next. */
let github: { id: number; email: string; verified: boolean };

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
  const parse = (): Record<string, unknown> | null => {
    try {
      return text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  return { status: res.status, body: parse(), res };
}

const signIn = (email: string, password = PASSWORD) =>
  call(null, 'POST', '/api/auth/sign-in/email', { email, password });

/** The links in the mails sent to an address, newest last. */
function linksTo(email: string): URL[] {
  return sent
    .filter((m) => m.to === email)
    .flatMap((m) => /https?:\/\/\S+/.exec(m.text) ?? [])
    .map((href) => new URL(href));
}

/** Opens a mailed link as a browser would, without following its redirect. */
async function open(link: URL, cookie?: string) {
  const res = await app.request(`${link.pathname}${link.search}`, {
    headers: { origin: BASE.origin, ...(cookie ? { cookie } : {}) },
  });
  return { status: res.status, location: res.headers.get('location'), res };
}

/** Fills in the sign-up form as a person would: it waits a moment before sending. */
async function signUp(email: string, extra: Record<string, unknown> = {}) {
  const { token } = (await call(null, 'GET', '/api/join-form')).body as { token: string };
  clock += MIN_FORM_MS;
  return call(null, 'POST', '/api/auth/sign-up/email', {
    name: 'Juno',
    email,
    password: PASSWORD,
    form: token,
    website: '',
    ...extra,
  });
}

/** Where a redirect goes on this server, without its origin. */
const pathOf = (location: string | null) => {
  const url = new URL(location ?? '', BASE);
  return `${url.pathname}${url.search}`;
};

/** The error a redirect to the sign-in page carries, or `null` when it went elsewhere. */
function errorOf(location: string): string | null {
  const url = new URL(location, BASE);
  return url.pathname === '/app/sign-in' ? url.searchParams.get('error') : null;
}

/** Signs in with GitHub: starts at Daymark, comes back from GitHub with a code. */
async function withGithub(cookie: string | null = null, path = '/api/auth/sign-in/social') {
  const begin = await call(cookie, 'POST', path, { provider: 'github' });
  expect(begin.status).toBe(200);
  const url = new URL(String(begin.body?.url));
  expect(url.origin).toBe('https://github.com');
  expect(url.searchParams.get('redirect_uri')).toBe(`${BASE.origin}/api/auth/callback/github`);
  const state = url.searchParams.get('state') ?? '';
  const jar = [cookie, ...cookies(begin.res)].filter(Boolean).join('; ');
  const back = await app.request(`/api/auth/callback/github?code=fine&state=${state}`, {
    headers: { cookie: jar },
  });
  return {
    status: back.status,
    location: back.headers.get('location') ?? '',
    session: sessionCookie(back),
    cookies: cookies(back),
  };
}

function start({ mail = true }: { mail?: boolean } = {}) {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  sent = [];
  mailDown = false;
  mailHeld = null;
  clock = Date.UTC(2031, 5, 1);
  const mailer = mail
    ? {
        send: (m: Mail) => {
          if (mailDown) return Promise.reject(new Error('down'));
          sent.push(m);
          return mailHeld ?? Promise.resolve();
        },
      }
    : null;
  const providers = { github: { clientId: 'gh-id', clientSecret: 'gh-secret' } };
  auth = createAuth({
    db,
    baseUrl: BASE,
    secret: SECRET,
    mode: 'multi-user',
    rateLimit: false,
    mailer,
    providers,
  });
  const run = () =>
    createApp({
      db,
      auth,
      baseUrl: BASE,
      mode: 'multi-user',
      mailer,
      providers,
      secret: SECRET,
      now: () => clock,
    });
  app = run();
  restart = () => {
    app = run();
  };
}

/** GitHub's servers, as Better Auth asks them. */
function stubGithub() {
  vi.stubGlobal('fetch', (input: Request | string | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const json = (body: unknown) =>
      Promise.resolve(
        new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }),
      );
    if (url.href === 'https://github.com/login/oauth/access_token') {
      expect(init?.method ?? (input instanceof Request ? input.method : 'GET')).toBe('POST');
      return json({ access_token: 'gho_secret', token_type: 'bearer', scope: 'read:user' });
    }
    if (url.href === 'https://api.github.com/user') {
      return json({ id: github.id, login: 'juno', name: 'Juno Marsh', email: github.email });
    }
    if (url.href === 'https://api.github.com/user/emails') {
      return json([{ email: github.email, primary: true, verified: github.verified }]);
    }
    return Promise.reject(new Error(`Unexpected fetch: ${url.href}`));
  });
}

beforeEach(async () => {
  start();
  stubGithub();
  github = { id: 4242, email: 'juno@example.com', verified: true };
  const via = await joining(auth, db, 'cy@example.com', 'Cy', PASSWORD);
  const res = await call(null, 'POST', via.path, via.json);
  admin = { ...((await call(sessionCookie(res.res), 'GET', '/api/me')).body as User), cookie: '' };
  admin.cookie = sessionCookie(res.res) ?? '';
  sent = [];
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  close();
});

const userRow = (email: string) =>
  db.get<{
    id: string;
    email_verified: number;
    must_confirm_email: number;
    awaiting_approval: number;
  }>(
    sql`select id, email_verified, must_confirm_email, awaiting_approval from users where email = ${email}`,
  );

describe('signing up on one’s own', () => {
  it('needs mail: without it registration stays closed whatever is asked', async () => {
    close();
    start({ mail: false });
    const via = await joining(auth, db, 'cy@example.com', 'Cy', PASSWORD);
    const first = await call(null, 'POST', via.path, via.json);
    const cy = sessionCookie(first.res) ?? '';
    const refused = await call(cy, 'PATCH', '/api/settings', { registration: 'open' });
    expect(refused).toMatchObject({ status: 400, body: { code: 'needs-mail' } });
    expect((await call(null, 'GET', '/api/instance')).body).toMatchObject({
      signUp: 'closed',
      magicLink: false,
    });
    expect((await signUp('juno@example.com')).status).toBe(403);
    expect(
      (await call(null, 'POST', '/api/auth/sign-in/magic-link', { email: 'a@b.co' })).status,
    ).toBe(404);
  });

  it('confirms the address before the account works, and signs nobody in by the link', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    expect((await call(null, 'GET', '/api/instance')).body).toMatchObject({ signUp: 'open' });

    const res = await signUp('Juno@Example.com');
    expect(res.status).toBe(200);
    expect(sessionCookie(res.res)).toBeNull();
    expect(userRow('juno@example.com')).toMatchObject({
      email_verified: 0,
      must_confirm_email: 1,
      awaiting_approval: 0,
    });
    // Not before the address is confirmed.
    expect(await signIn('juno@example.com')).toMatchObject({
      status: 403,
      body: { code: 'EMAIL_NOT_CONFIRMED' },
    });

    const [link] = linksTo('juno@example.com');
    expect(link?.pathname).toBe('/api/auth/verify-email');
    expect(sent[0]?.subject).toBe('Confirm your email for Daymark');
    const opened = await open(link ?? BASE);
    expect(opened.status).toBe(302);
    expect(opened.location).toBe('/app/sign-in?confirmed=1');
    expect(sessionCookie(opened.res)).toBeNull();
    expect(userRow('juno@example.com')).toMatchObject({ email_verified: 1, must_confirm_email: 0 });

    const now = await signIn('juno@example.com');
    expect(now.status).toBe(200);
    expect(sessionCookie(now.res)).not.toBeNull();
  });

  it('says the same for an address that already has an account, and changes nothing', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    const res = await signUp('cy@example.com');
    expect(res.status).toBe(200);
    expect(sessionCookie(res.res)).toBeNull();
    expect((await signIn('cy@example.com')).status).toBe(200);
    // The one mail holds no link that confirms or signs in: only the sign-in page's address.
    expect(linksTo('cy@example.com').map(String)).toEqual(['http://localhost:3000/app/sign-in']);
    // To the letter: nothing in the answer tells the two apart.
    expect((await signUp('new@example.com')).body).toEqual(res.body);
  });

  it('tells the owner of an address by mail when someone signs up with it again', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    const mails = () => sent.filter((m) => m.to === 'cy@example.com');
    await signUp('cy@example.com', { name: 'Win at evil.example' });
    expect(mails().map((m) => m.subject)).toEqual(['You already have a Daymark account']);
    expect(mails()[0]?.text).toContain('http://localhost:3000/app/sign-in');
    // Nothing the other person typed is in it, and it can't be used to fill a mailbox.
    expect(mails()[0]?.text).not.toContain('evil');
    for (let i = 0; i < 4; i++) await signUp('cy@example.com');
    expect(mails()).toHaveLength(3);
  });

  it('mails one address three links of a kind in a quarter of an hour, answering alike after', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    await signUp('juno@example.com');
    for (const path of ['send-verification-email', 'sign-in/magic-link']) {
      sent = [];
      const ask = () => call(null, 'POST', `/api/auth/${path}`, { email: 'Juno@example.com' });
      const answers = [];
      for (let i = 0; i < 4; i++) answers.push(await ask());
      expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200]);
      expect(answers[3]?.body).toEqual(answers[0]?.body);
      expect(linksTo('juno@example.com')).toHaveLength(3);
      clock += 15 * 60_000;
      await ask();
      expect(linksTo('juno@example.com')).toHaveLength(4);
    }
  });

  it('answers a request for a link before its mail has gone, so the time tells nothing', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    await signUp('rosa@example.com');
    await open(linksTo('rosa@example.com').at(-1) ?? BASE);
    sent = [];
    mailHeld = new Promise(() => undefined);
    for (const [path, email] of [
      ['sign-in/magic-link', 'rosa@example.com'],
      ['request-password-reset', 'rosa@example.com'],
    ] as const) {
      expect((await call(null, 'POST', `/api/auth/${path}`, { email })).status).toBe(200);
      expect(linksTo(email).length).toBeGreaterThan(0);
      sent = [];
    }
    expect((await signUp('juno@example.com')).status).toBe(200);
    expect(linksTo('juno@example.com')).toHaveLength(1);
  }, 5000);

  it('forgets a sign-up nobody confirmed for a week, and no other account', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    await signUp('juno@example.com');
    await signUp('rosa@example.com');
    await open(linksTo('rosa@example.com').at(-1) ?? BASE);
    const made = Number(
      db.get<{ at: number }>(
        sql`select updated_at as at from users where email = 'juno@example.com'`,
      ).at,
    );
    const people = () => db.all(sql`select id from users`).length;
    const before = people();
    expect(sweepUnconfirmed(db, made + UNCONFIRMED_MS - 1)).toBe(0);
    expect(sweepUnconfirmed(db, made + UNCONFIRMED_MS + 60_000)).toBe(1);
    expect(people()).toBe(before - 1);
    expect(db.all(sql`select id from users where email = 'juno@example.com'`)).toHaveLength(0);
    // The address can sign up again, and asking for another link gives it another week.
    expect((await signUp('juno@example.com')).status).toBe(200);
  });

  it('keeps a sign-up whose link was just sent again, and an admin whatever they confirmed', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    await signUp('juno@example.com');
    const age = (email: string) =>
      db.run(sql`update users set created_at = 0, updated_at = 0 where email = ${email}`);
    age('juno@example.com');
    clock += 3600_000;
    await call(null, 'POST', '/api/auth/send-verification-email', { email: 'juno@example.com' });
    expect(sweepUnconfirmed(db, Date.now())).toBe(0);
    // Made an admin before they confirmed: nobody else may be left to run this Daymark.
    db.run(sql`update users set role = 'admin' where email = 'juno@example.com'`);
    age('juno@example.com');
    expect(sweepUnconfirmed(db, Date.now())).toBe(0);
    // Until they confirm they can't sign in, so the other admin stays the last one.
    const me = (await call(admin, 'GET', '/api/me')).body as { id: string };
    expect(isLastAdmin(db, me.id)).toBe(true);
    db.run(sql`update users set role = 'user' where email = 'juno@example.com'`);
    expect(sweepUnconfirmed(db, Date.now())).toBe(1);
  });

  it('starts an unconfirmed sign-up over, so an earlier password never rides on the owner’s link', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    // Someone signs up with Juno's address and a password of their own.
    await signUp('juno@example.com', { password: 'not junos password at all' });
    const [first] = linksTo('juno@example.com');
    // Juno signs up too: the earlier, unconfirmed account is gone, and Juno's is made.
    expect((await signUp('juno@example.com')).status).toBe(200);
    expect(db.all(sql`select id from users where email = 'juno@example.com'`)).toHaveLength(1);
    // The first mail's link was for the account that is gone: it confirms nothing.
    expect(errorOf((await open(first ?? BASE)).location ?? '')).toBe('INVALID_TOKEN');
    expect(userRow('juno@example.com')).toMatchObject({ email_verified: 0 });
    // Juno's own link confirms Juno's account, with Juno's password.
    await open(linksTo('juno@example.com').at(-1) ?? BASE);
    expect((await signIn('juno@example.com', 'not junos password at all')).status).toBe(401);
    expect((await signIn('juno@example.com')).status).toBe(200);
  });

  it('turns away a form sent too fast or by someone filling the hidden field', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    const { token } = (await call(null, 'GET', '/api/join-form')).body as { token: string };
    const fast = await call(null, 'POST', '/api/auth/sign-up/email', {
      name: 'Bot',
      email: 'bot@example.com',
      password: PASSWORD,
      form: token,
    });
    expect(fast).toMatchObject({ status: 400, body: { code: 'too-fast' } });
    const unsigned = await call(null, 'POST', '/api/auth/sign-up/email', {
      name: 'Bot',
      email: 'bot@example.com',
      password: PASSWORD,
    });
    expect(unsigned).toMatchObject({ status: 400, body: { code: 'form-stale' } });
    // The hidden field: it looks as if it worked, and nothing happens.
    const honey = await signUp('bot@example.com', { website: 'https://spam.example' });
    expect(honey.status).toBe(200);
    expect(userRow('bot@example.com')).toBeUndefined();
    expect(sent).toEqual([]);
    // Better Auth's own fields can't be slipped in.
    const sneaky = await signUp('bot@example.com', { role: 'admin' });
    expect(sneaky.status).toBe(400);
  });

  it('keeps someone who asked for approval out until an admin gives it', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'approval' });
    expect((await call(null, 'GET', '/api/instance')).body).toMatchObject({ signUp: 'approval' });
    await signUp('juno@example.com');
    const [link] = linksTo('juno@example.com');
    await open(link ?? BASE);
    expect(await signIn('juno@example.com')).toMatchObject({
      status: 403,
      body: { code: 'AWAITING_APPROVAL' },
    });

    const list = (await call(admin, 'GET', '/api/admin/users')).body as {
      users: { id: string; email: string; awaitingApproval: boolean; password: boolean }[];
    };
    const juno = list.users.find((u) => u.email === 'juno@example.com');
    expect(juno).toMatchObject({ awaitingApproval: true, password: true });
    const id = juno?.id ?? '';
    // Only admins approve; anyone else finds nothing there.
    const ana = await joining(auth, db, 'ana@example.com', 'Ana', PASSWORD);
    const anaCookie = sessionCookie((await call(null, 'POST', ana.path, ana.json)).res) ?? '';
    expect((await call(anaCookie, 'POST', `/api/admin/users/${id}/approve`)).status).toBe(404);
    const approved = await call(admin, 'POST', `/api/admin/users/${id}/approve`);
    expect(approved).toMatchObject({ status: 200, body: { awaitingApproval: false } });
    expect((await call(admin, 'POST', `/api/admin/users/${id}/approve`)).status).toBe(409);
    expect((await signIn('juno@example.com')).status).toBe(200);
  });

  it('brings a sign-in link that waits for approval back to the sign-in page with the reason', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'approval' });
    await call(null, 'POST', '/api/auth/sign-in/magic-link', { email: 'rosa@example.com' });
    const [link] = linksTo('rosa@example.com');
    const opened = await open(link ?? BASE);
    expect(opened.status).toBe(302);
    expect(pathOf(opened.location)).toBe('/app/sign-in?error=AWAITING_APPROVAL');
    expect(sessionCookie(opened.res)).toBeNull();
    expect(userRow('rosa@example.com')).toMatchObject({ awaiting_approval: 1 });
  });

  it('takes only the listed email domains, for every way of joining', async () => {
    await call(admin, 'PATCH', '/api/settings', {
      registration: 'open',
      signUpDomains: ['family.example'],
    });
    expect(getSettings(db).signUpDomains).toEqual(['family.example']);
    expect((await signUp('juno@example.com')).body).toMatchObject({ code: 'DOMAIN_NOT_ALLOWED' });
    expect(userRow('juno@example.com')).toBeUndefined();
    // A sign-in link to such an address answers the same, and sends nothing.
    const link = await call(null, 'POST', '/api/auth/sign-in/magic-link', {
      email: 'juno@example.com',
    });
    expect(link.status).toBe(200);
    expect(sent).toEqual([]);
    // GitHub can't make the account either.
    const back = await withGithub();
    expect(errorOf(back.location)).toBe('DOMAIN_NOT_ALLOWED');
    expect(userRow('juno@example.com')).toBeUndefined();

    expect((await signUp('rosa@family.example')).status).toBe(200);
  });
});

describe('sign-in links', () => {
  it('signs a confirmed account in once, and makes a new one only where people may join', async () => {
    // The first account's address isn't confirmed yet: no link goes to it until it is.
    const before = await call(null, 'POST', '/api/auth/sign-in/magic-link', {
      email: 'cy@example.com',
    });
    expect(before.status).toBe(200);
    expect(sent).toEqual([]);
    db.run(sql`update users set email_verified = 1 where email = 'cy@example.com'`);
    const asked = await call(null, 'POST', '/api/auth/sign-in/magic-link', {
      email: 'Cy@example.com',
      callbackURL: 'https://evil.example',
    });
    expect(asked).toMatchObject({ status: 200, body: { status: true } });
    const [link] = linksTo('cy@example.com');
    expect(link?.searchParams.get('callbackURL')).toBe('/app');
    // The token is kept as a hash, never as it was sent.
    const token = link?.searchParams.get('token') ?? '';
    const stored = db.all<{ identifier: string }>(sql`select identifier from verifications`);
    expect(stored.some((v) => v.identifier.includes(token))).toBe(false);
    const opened = await open(link ?? BASE);
    expect(pathOf(opened.location)).toBe('/app');
    expect(sessionCookie(opened.res)).not.toBeNull();
    expect(errorOf((await open(link ?? BASE)).location ?? '')).toBe('INVALID_TOKEN');

    // Closed registration: no account and no mail for a new address, and the same answer.
    const unknown = await call(null, 'POST', '/api/auth/sign-in/magic-link', {
      email: 'new@example.com',
    });
    expect(unknown.body).toEqual(asked.body);
    expect(linksTo('new@example.com')).toEqual([]);

    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    await call(null, 'POST', '/api/auth/sign-in/magic-link', { email: 'new@example.com' });
    const [welcome] = linksTo('new@example.com');
    const made = await open(welcome ?? BASE);
    expect(pathOf(made.location)).toBe('/app/start');
    expect(userRow('new@example.com')).toMatchObject({ email_verified: 1, must_confirm_email: 0 });
    // Made by a link: no password, and an admin's password link can't add one.
    const me = (await call(sessionCookie(made.res), 'GET', '/api/account/sign-in')).body;
    expect(me).toMatchObject({ password: false, providers: [], emailConfirmed: true });
    const id = userRow('new@example.com')?.id ?? '';
    expect(await call(admin, 'POST', `/api/admin/users/${id}/password-link`)).toMatchObject({
      status: 409,
      body: { code: 'no-password' },
    });
    sent = [];
    await call(null, 'POST', '/api/auth/request-password-reset', { email: 'new@example.com' });
    expect(sent).toEqual([]);
  });

  it('doesn’t skip the code from an authenticator app', async () => {
    db.run(sql`update users set email_verified = 1 where email = 'cy@example.com'`);
    const { codeFor } = await addApp(admin);
    await call(null, 'POST', '/api/auth/sign-in/magic-link', { email: 'cy@example.com' });
    const [link] = linksTo('cy@example.com');
    const opened = await open(link ?? BASE);
    expect(opened.location).toBe(`${BASE.origin}/app/sign-in?step=code`);
    expect(sessionCookie(opened.res)).toBeNull();
    // The session it made is gone, not only its cookie.
    expect(db.all(sql`select id from sessions where user_id = ${admin.id}`)).toHaveLength(1);
    const pending = cookies(opened.res).find((c) => c.startsWith('daymark.two_factor=')) ?? '';
    expect(pending).not.toBe('');
    const wrong = await call(pending, 'POST', '/api/auth/two-factor/verify-totp', {
      code: '000000',
    });
    expect(wrong.status).toBe(401);
    const right = await call(pending, 'POST', '/api/auth/two-factor/verify-totp', {
      code: codeFor(),
    });
    expect(right.status).toBe(200);
    expect(sessionCookie(right.res)).not.toBeNull();
  });
});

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

/** Turns on the authenticator app, as the account screen does. */
async function addApp(who: Who) {
  const enabled = await call(who, 'POST', '/api/auth/two-factor/enable', { password: PASSWORD });
  expect(enabled.status).toBe(200);
  const { totpURI } = enabled.body as { totpURI: string };
  const verified = await call(who, 'POST', '/api/auth/two-factor/verify-totp', {
    code: totp(totpURI),
  });
  expect(verified.status).toBe(200);
  who.cookie = sessionCookie(verified.res) ?? who.cookie;
  // The next code: the one just used is spent.
  return { codeFor: () => totp(totpURI, Date.now() + 30_000) };
}

describe('Google, Facebook and GitHub', () => {
  it('shows only providers with keys, and answers only for them', async () => {
    expect((await call(null, 'GET', '/api/instance')).body).toMatchObject({
      providers: ['github'],
      magicLink: true,
    });
    const google = await call(null, 'POST', '/api/auth/sign-in/social', { provider: 'google' });
    expect(google.status).toBe(404);
    const apple = await call(null, 'POST', '/api/auth/sign-in/social', { provider: 'apple' });
    expect(apple.status).toBe(400);
  });

  it('makes an account where people may join, with no password and no tokens kept', async () => {
    const closed = await withGithub();
    expect(errorOf(closed.location)).toBe('REGISTRATION_CLOSED');
    expect(userRow('juno@example.com')).toBeUndefined();

    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    const back = await withGithub();
    expect(back.location).toBe('/app/start');
    expect(back.session).not.toBeNull();
    // GitHub vouched for the address: nothing to confirm.
    expect(userRow('juno@example.com')).toMatchObject({ email_verified: 1, must_confirm_email: 0 });
    expect(
      db.get(
        sql`select access_token, refresh_token, id_token, password from accounts where provider_id = 'github'`,
      ),
    ).toEqual({ access_token: null, refresh_token: null, id_token: null, password: null });
    const ways = (await call(back.session, 'GET', '/api/account/sign-in')).body as {
      providers: { id: string; providerId: string }[];
    };
    expect(ways).toMatchObject({ password: false, providers: [{ providerId: 'github' }] });
    // The only way in can't be unlinked, here or through Better Auth's own route.
    const id = ways.providers[0]?.id ?? '';
    const unlink = await call(back.session, 'DELETE', `/api/account/providers/${id}`);
    expect(unlink).toMatchObject({ status: 409, body: { code: 'last-way-in' } });
    const direct = await call(back.session, 'POST', '/api/auth/unlink-account', { accountId: id });
    expect(direct.status).toBe(404);
    expect(db.all(sql`select id from accounts where provider_id = 'github'`)).toHaveLength(1);
    // A second visit signs in to the same account.
    const again = await withGithub();
    expect(again.location).toBe('/app');
  });

  it('takes no ID token from the browser: only the redirect flow, where the code is asked for', async () => {
    const keys = { google: { clientId: 'g-id', clientSecret: 'g-secret' } };
    const google = createAuth({
      db,
      baseUrl: BASE,
      secret: SECRET,
      mode: 'multi-user',
      rateLimit: false,
      providers: keys,
    });
    const idToken = { token: 'header.payload.signature' };
    // Better Auth itself refuses it for every provider here.
    const direct = await google.handler(
      new Request(new URL('/api/auth/sign-in/social', BASE), {
        method: 'POST',
        headers: { origin: BASE.origin, 'content-type': 'application/json' },
        body: JSON.stringify({ provider: 'google', idToken }),
      }),
    );
    expect(direct.status).toBe(404);
    expect(await direct.json()).toMatchObject({ code: 'ID_TOKEN_NOT_SUPPORTED' });
    expect(direct.headers.getSetCookie().join()).not.toContain('session_token');
    // And Daymark's routes in front take nothing but the provider's name.
    const signIn = await call(null, 'POST', '/api/auth/sign-in/social', {
      provider: 'github',
      idToken,
    });
    expect(signIn.status).toBe(400);
    const link = await call(admin, 'POST', '/api/auth/link-social', {
      provider: 'github',
      idToken,
    });
    expect(link.status).toBe(400);
  });

  it('turns on the code from an app without a password only for an account that has none', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    const back = await withGithub();
    const enabled = await call(back.session, 'POST', '/api/auth/two-factor/enable', {});
    expect(enabled.status).toBe(200);
    expect(enabled.body).toMatchObject({ totpURI: expect.stringContaining('otpauth://') });
    // An account with a password still has to give it.
    const refused = await call(admin, 'POST', '/api/auth/two-factor/enable', {});
    expect(refused.status).toBe(400);
  });

  it('waits for the address when GitHub hasn’t confirmed it, and for approval when asked', async () => {
    await call(admin, 'PATCH', '/api/settings', { registration: 'approval' });
    github.verified = false;
    const back = await withGithub();
    expect(back.session).toBeNull();
    expect(errorOf(back.location)).toBe('EMAIL_NOT_CONFIRMED');
    expect(userRow('juno@example.com')).toMatchObject({
      email_verified: 0,
      must_confirm_email: 1,
      awaiting_approval: 1,
    });
    const [link] = linksTo('juno@example.com');
    await open(link ?? BASE);
    expect(errorOf((await withGithub()).location)).toBe('AWAITING_APPROVAL');
  });

  it('joins an account with the same confirmed address, and never an unconfirmed one', async () => {
    // Cy's address is confirmed here, and GitHub confirms it there.
    db.run(sql`update users set email_verified = 1 where email = 'cy@example.com'`);
    github = { id: 1, email: 'cy@example.com', verified: true };
    const joined = await withGithub();
    expect(joined.location).toBe('/app');
    expect(joined.session).not.toBeNull();
    const ways = (await call(admin, 'GET', '/api/account/sign-in')).body;
    expect(ways).toMatchObject({ password: true, providers: [{ providerId: 'github' }] });

    // An address GitHub hasn't confirmed never reaches an existing account.
    github = { id: 2, email: 'ana@example.com', verified: false };
    const ana = await joining(auth, db, 'ana@example.com', 'Ana', PASSWORD);
    await call(null, 'POST', ana.path, ana.json);
    const takeover = await withGithub();
    expect(takeover.session).toBeNull();
    expect(errorOf(takeover.location)).toBe('account_not_linked');

    // Nor does a confirmed one reach an account whose own address nobody confirmed.
    db.run(sql`update users set email_verified = 0 where email = 'ana@example.com'`);
    github = { id: 3, email: 'ana@example.com', verified: true };
    const squat = await withGithub();
    expect(squat.session).toBeNull();
    expect(errorOf(squat.location)).toBe('account_not_linked');
    const accounts = db.all(sql`select provider_id from accounts where provider_id = 'github'`);
    expect(accounts).toHaveLength(1);
  });

  it('links from the account screen only with a confirmed address, and unlinks', async () => {
    const ana = await joining(auth, db, 'ana@example.com', 'Ana', PASSWORD);
    const anaCookie = sessionCookie((await call(null, 'POST', ana.path, ana.json)).res) ?? '';
    db.run(sql`update users set email_verified = 0 where email = 'ana@example.com'`);
    github = { id: 7, email: 'ana@example.com', verified: true };
    const refused = await call(anaCookie, 'POST', '/api/auth/link-social', { provider: 'github' });
    expect(refused).toMatchObject({ status: 403, body: { code: 'EMAIL_NOT_CONFIRMED' } });

    db.run(sql`update users set email_verified = 1 where email = 'ana@example.com'`);
    const linked = await withGithub(anaCookie, '/api/auth/link-social');
    expect(linked.location).toBe('/app/account?linked=github');
    const ways = (await call(anaCookie, 'GET', '/api/account/sign-in')).body as {
      providers: { id: string; providerId: string }[];
    };
    expect(ways.providers).toHaveLength(1);

    // A different address at GitHub never links.
    github = { id: 8, email: 'someone@example.com', verified: true };
    db.run(sql`delete from accounts where provider_id = 'github'`);
    const other = await withGithub(anaCookie, '/api/auth/link-social');
    expect(other.location).toContain('/app/account?error=');

    // With the password still there, GitHub can go; the password itself can't.
    github = { id: 7, email: 'ana@example.com', verified: true };
    await withGithub(anaCookie, '/api/auth/link-social');
    const linkId = (
      (await call(anaCookie, 'GET', '/api/account/sign-in')).body as { providers: { id: string }[] }
    ).providers[0]?.id;
    const unlinked = await call(anaCookie, 'DELETE', `/api/account/providers/${linkId ?? ''}`);
    expect(unlinked.status).toBe(204);
    expect(db.all(sql`select id from accounts where provider_id = 'github'`)).toEqual([]);
    // The password is no provider: it can't be unlinked, and someone else's link isn't found.
    const password = db.get<{ id: string }>(
      sql`select id from accounts where provider_id = 'credential' and user_id = ${userRow('ana@example.com')?.id ?? ''}`,
    );
    const keep = await call(anaCookie, 'DELETE', `/api/account/providers/${password?.id ?? ''}`);
    expect(keep.status).toBe(404);
    expect((await signIn('ana@example.com')).status).toBe(200);
  });

  it('asks for the code from an app after GitHub, as after a password', async () => {
    db.run(sql`update users set email_verified = 1 where email = 'cy@example.com'`);
    github = { id: 1, email: 'cy@example.com', verified: true };
    await withGithub();
    const before = db.all(sql`select id from sessions where user_id = ${admin.id}`).length;
    const { codeFor } = await addApp(admin);
    const back = await withGithub();
    expect(back.session).toBeNull();
    expect(back.location).toBe(`${BASE.origin}/app/sign-in?step=code`);
    expect(db.all(sql`select id from sessions where user_id = ${admin.id}`)).toHaveLength(before);
    const pending = back.cookies.find((c) => c.startsWith('daymark.two_factor=')) ?? '';
    const right = await call(pending, 'POST', '/api/auth/two-factor/verify-totp', {
      code: codeFor(),
    });
    expect(right.status).toBe(200);
  });

  it('leaves a session owing a second step owing it, with linking closed', async () => {
    db.run(sql`update users set email_verified = 1 where email = 'cy@example.com'`);
    await call(admin, 'PATCH', '/api/settings', { secondStep: 'admins' });
    github = { id: 1, email: 'cy@example.com', verified: true };
    const back = await withGithub();
    expect(back.location).toBe('/app');
    const me = await call(back.session, 'GET', '/api/me');
    expect(me.body).toMatchObject({ secondStepNeeded: true });
    expect((await call(back.session, 'GET', '/api/decks')).status).toBe(403);
    const link = await call(back.session, 'POST', '/api/auth/link-social', { provider: 'github' });
    expect(link).toMatchObject({ status: 403, body: { code: 'second-step' } });
    expect((await call(back.session, 'DELETE', '/api/account/providers/x')).status).toBe(403);
    expect((await call(back.session, 'GET', '/api/auth/list-accounts')).status).toBe(403);
    // Signing in again another way stays open: it makes a new session, not this one.
    const again = await call(back.session, 'POST', '/api/auth/sign-in/social', {
      provider: 'github',
    });
    expect(again.status).toBe(200);
    const mailed = await call(back.session, 'POST', '/api/auth/sign-in/magic-link', {
      email: 'cy@example.com',
    });
    expect(mailed.status).toBe(200);
  });
});

describe('invitations', () => {
  async function invite(email: string | null) {
    const made = await call(admin, 'POST', '/api/admin/invites', { email });
    return new URL(String(made.body?.link)).pathname.split('/').pop() ?? '';
  }

  it('count as confirmed when they named the address, which the account must use', async () => {
    const token = await invite('rosa@example.com');
    const other = await call(null, 'POST', `/api/invites/${token}`, {
      name: 'Rosa',
      email: 'someone@example.com',
      password: PASSWORD,
    });
    expect(other).toMatchObject({ status: 400, body: { code: 'invite-email' } });
    const res = await call(null, 'POST', `/api/invites/${token}`, {
      name: 'Rosa',
      email: 'Rosa@Example.com',
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(sessionCookie(res.res)).not.toBeNull();
    expect(userRow('rosa@example.com')).toMatchObject({ email_verified: 1, must_confirm_email: 0 });
    expect(sent).toEqual([]);
  });

  it('work at once without a named address, which is confirmed by mail for password links', async () => {
    const token = await invite(null);
    const res = await call(null, 'POST', `/api/invites/${token}`, {
      name: 'Sam',
      email: 'sam@example.com',
      password: PASSWORD,
    });
    expect(sessionCookie(res.res)).not.toBeNull();
    expect(userRow('sam@example.com')).toMatchObject({ email_verified: 0, must_confirm_email: 0 });
    // No password link to an address nobody confirmed.
    const [confirm] = linksTo('sam@example.com');
    sent = [];
    await call(null, 'POST', '/api/auth/request-password-reset', { email: 'sam@example.com' });
    expect(sent).toEqual([]);
    await open(confirm ?? BASE);
    await call(null, 'POST', '/api/auth/request-password-reset', { email: 'sam@example.com' });
    expect(sent.map((m) => m.subject)).toEqual(['Choose a new Daymark password']);
    expect((await signIn('sam@example.com')).status).toBe(200);
  });

  it('mail another confirming link a few times an hour, not on every ask', async () => {
    const token = await invite(null);
    const res = await call(null, 'POST', `/api/invites/${token}`, {
      name: 'Sam',
      email: 'sam@example.com',
      password: PASSWORD,
    });
    const sam = sessionCookie(res.res) ?? '';
    sent = [];
    const answers: number[] = [];
    for (let i = 0; i < 5; i++) {
      answers.push((await call(sam, 'POST', '/api/account/confirm-email')).status);
    }
    expect(answers).toEqual([204, 204, 204, 429, 429]);
    expect(linksTo('sam@example.com')).toHaveLength(3);
  });
});

describe('a deck’s invitation links, with mail', () => {
  /** Ben, who is no admin, has a deck of his own and signs in. */
  async function ben(): Promise<Who> {
    const via = await joining(auth, db, 'ben@example.com', 'Ben', PASSWORD);
    const cookie = sessionCookie((await call(null, 'POST', via.path, via.json)).res) ?? '';
    return { ...((await call(cookie, 'GET', '/api/me')).body as User), cookie };
  }
  async function deckOf(who: Who): Promise<string> {
    return String((await call(who, 'POST', '/api/decks', { name: 'Summer' })).body?.id);
  }
  async function linkTo(deck: string, who: Who): Promise<string> {
    const made = await call(who, 'POST', `/api/decks/${deck}/invites`, { role: 'viewer' });
    return new URL(String(made.body?.link)).pathname.split('/').pop() ?? '';
  }
  const accept = (token: string, email: string, password = PASSWORD) =>
    call(null, 'POST', `/api/invites/${token}`, { name: 'Sam', email, password });
  const settings = (patch: Record<string, unknown>) => call(admin, 'PATCH', '/api/settings', patch);

  it('make an account that works only once its address is confirmed', async () => {
    const who = await ben();
    const res = await accept(await linkTo(await deckOf(who), who), 'Sam@example.com');
    expect(res).toMatchObject({
      status: 202,
      body: { confirm: 'sam@example.com', approval: false },
    });
    expect(sessionCookie(res.res)).toBeNull();
    expect(userRow('sam@example.com')).toMatchObject({ email_verified: 0, must_confirm_email: 1 });
    expect(await signIn('sam@example.com')).toMatchObject({
      status: 403,
      body: { code: 'EMAIL_NOT_CONFIRMED' },
    });
    // The mailed link confirms it, and the deck is there.
    await open(linksTo('sam@example.com')[0] ?? BASE);
    const cookie = sessionCookie((await signIn('sam@example.com')).res);
    const decks = (await call(cookie, 'GET', '/api/decks')).body as unknown as { name: string }[];
    expect(decks.map((d) => d.name)).toEqual(['Summer']);
  });

  it('ask for it when an admin made the link too', async () => {
    const res = await accept(await linkTo(await deckOf(admin), admin), 'sam@example.com');
    expect(res.status).toBe(202);
    expect((await signIn('sam@example.com')).status).toBe(403);
  });

  it('never keep an address from whoever owns it, nor get decks shared with it', async () => {
    const mallory = await ben();
    const token = await linkTo(await deckOf(mallory), mallory);
    await accept(token, 'rosa@example.com', 'a password Rosa never chose');
    const deck = await deckOf(admin);
    // Adding Rosa by email mails her an invitation, whoever holds the address here.
    sent = [];
    const invited = await call(admin, 'POST', `/api/decks/${deck}/members`, {
      email: 'rosa@example.com',
      role: 'editor',
    });
    expect(invited).toMatchObject({ status: 201, body: { mailed: true, link: null } });
    const members = async () =>
      ((await call(admin, 'GET', `/api/decks/${deck}/members`)).body as { members: unknown[] })
        .members;
    expect(await members()).toHaveLength(1);
    // Rosa opens it: the waiting account goes, and the one she makes joins the deck.
    const mailed = linksTo('rosa@example.com')[0]?.pathname.split('/').pop() ?? '';
    const mine = await accept(mailed, 'rosa@example.com', 'Rosa’s own long password');
    expect(mine.status).toBe(200);
    expect(sessionCookie(mine.res)).not.toBeNull();
    expect((await signIn('rosa@example.com', 'a password Rosa never chose')).status).toBe(401);
    expect(await members()).toHaveLength(2);
  });

  it('start an unconfirmed account over, so nobody’s earlier password works', async () => {
    const who = await ben();
    const deck = await deckOf(who);
    await accept(await linkTo(deck, who), 'sam@example.com', 'somebody else’s password');
    expect((await accept(await linkTo(deck, who), 'sam@example.com')).status).toBe(202);
    await open(linksTo('sam@example.com').at(-1) ?? BASE);
    expect((await signIn('sam@example.com', 'somebody else’s password')).status).toBe(401);
    expect((await signIn('sam@example.com')).status).toBe(200);
  });

  it('join the deck on confirming, never before, and can be withdrawn until then', async () => {
    const who = await ben();
    const deck = await deckOf(who);
    const token = await linkTo(deck, who);
    await accept(token, 'sam@example.com');
    const seen = async () =>
      (await call(who, 'GET', `/api/decks/${deck}/members`)).body as {
        members: { name: string }[];
        invites: { id: string }[];
      };
    const waiting = await seen();
    expect(waiting.members.map((m) => m.name)).toEqual(['Ben']);
    expect(waiting.invites).toHaveLength(1);
    expect((await call(null, 'GET', `/api/invites/${token}`)).status).toBe(404);
    const id = waiting.invites[0]?.id ?? '';
    expect((await call(who, 'DELETE', `/api/decks/${deck}/invites/${id}`)).status).toBe(204);
    await open(linksTo('sam@example.com')[0] ?? BASE);
    expect((await signIn('sam@example.com')).status).toBe(200);
    expect((await seen()).members.map((m) => m.name)).toEqual(['Ben']);
  });

  it('open again when someone else signs up with the address first', async () => {
    const who = await ben();
    const token = await linkTo(await deckOf(who), who);
    await accept(token, 'sam@example.com');
    await call(admin, 'PATCH', '/api/settings', { registration: 'open' });
    expect(
      (await signUp('sam@example.com', { password: 'a password Sam never chose' })).status,
    ).toBe(200);
    // The sign-up joins nothing, and Sam's link still works.
    expect((await accept(token, 'sam@example.com')).status).toBe(202);
    await open(linksTo('sam@example.com').at(-1) ?? BASE);
    const cookie = sessionCookie((await signIn('sam@example.com')).res);
    const decks = (await call(cookie, 'GET', '/api/decks')).body as unknown as unknown[];
    expect(decks).toHaveLength(1);
  });

  it('mail an address three times an hour at most', async () => {
    const who = await ben();
    const deck = await deckOf(who);
    for (let i = 0; i < 3; i++) {
      expect((await accept(await linkTo(deck, who), 'lou@example.com')).status).toBe(202);
    }
    const token = await linkTo(deck, who);
    expect((await accept(token, 'lou@example.com')).status).toBe(429);
    expect(linksTo('lou@example.com')).toHaveLength(3);
    // The link itself isn't used up.
    expect((await call(null, 'GET', `/api/invites/${token}`)).status).toBe(200);
  });

  it('mail only so many people a day through one person’s links, whatever their addresses', async () => {
    const who = await ben();
    const deck = await deckOf(who);
    // Nobody signs in to these accounts or opens their mails, so both slow parts are left out.
    vi.spyOn((await auth.$context).password, 'hash').mockResolvedValue('unused');
    const mails = vi.spyOn(auth.api, 'sendVerificationEmail').mockResolvedValue({ status: true });
    // Apart, but within a day: the limit on making links isn't what this is about.
    const link = async (maker: Who, deckId: string) => {
      clock += 40 * 60_000;
      return linkTo(deckId, maker);
    };
    for (let i = 0; i < LINK_MAILS_A_DAY; i++) {
      const res = await accept(await link(who, deck), `guest${String(i)}@example.com`);
      expect(res.status).toBe(202);
    }
    expect(mails).toHaveBeenCalledTimes(LINK_MAILS_A_DAY);
    // Nor by waiting for the server to start again; the count is in the database.
    restart();
    const token = await link(who, await deckOf(who));
    expect(await accept(token, 'one-more@example.com')).toMatchObject({
      status: 429,
      body: { code: 'link-mails' },
    });
    expect(mails).toHaveBeenCalledTimes(LINK_MAILS_A_DAY);
    expect(userRow('one-more@example.com')).toBeUndefined();
    // The link isn't used up, and nobody else's links are held back: an admin's have no limit.
    expect((await call(null, 'GET', `/api/invites/${token}`)).status).toBe(200);
    const admins = await deckOf(admin);
    expect((await accept(await link(admin, admins), 'one-more@example.com')).status).toBe(202);
  });

  it('keep to the email domains and approval, unless an admin made them', async () => {
    const who = await ben();
    const theirs = await deckOf(who);
    const admins = await deckOf(admin);
    expect(
      (await settings({ registration: 'approval', signUpDomains: ['example.org'] })).status,
    ).toBe(200);

    const token = await linkTo(theirs, who);
    expect(await accept(token, 'sam@example.com')).toMatchObject({
      status: 403,
      body: { code: 'DOMAIN_NOT_ALLOWED' },
    });
    expect(userRow('sam@example.com')).toBeUndefined();
    // Refused, the link still works for an address that may join.
    expect(await accept(token, 'sam@example.org')).toMatchObject({
      status: 202,
      body: { approval: true },
    });
    await open(linksTo('sam@example.org')[0] ?? BASE);
    expect(await signIn('sam@example.org')).toMatchObject({
      status: 403,
      body: { code: 'AWAITING_APPROVAL' },
    });

    expect(await accept(await linkTo(admins, admin), 'lou@example.com')).toMatchObject({
      status: 202,
      body: { approval: false },
    });
    await open(linksTo('lou@example.com')[0] ?? BASE);
    expect((await signIn('lou@example.com')).status).toBe(200);
  });

  it('say that an admin lets them in when the link was mailed to the address', async () => {
    const who = await ben();
    const deck = await deckOf(who);
    await settings({ registration: 'approval' });
    sent = [];
    await call(who, 'POST', `/api/decks/${deck}/members`, {
      email: 'sam@example.com',
      role: 'viewer',
    });
    const mailed = linksTo('sam@example.com')[0]?.pathname.split('/').pop() ?? '';
    const res = await accept(mailed, 'sam@example.com');
    // The address is proven already, so nothing is mailed and only the approval is left.
    expect(res).toMatchObject({ status: 202, body: { approval: true } });
    expect(res.body).not.toHaveProperty('confirm');
    expect(sessionCookie(res.res)).toBeNull();
    expect(linksTo('sam@example.com')).toHaveLength(1);
    expect(await signIn('sam@example.com')).toMatchObject({
      status: 403,
      body: { code: 'AWAITING_APPROVAL' },
    });

    const id = String(userRow('sam@example.com')?.id);
    expect((await call(admin, 'POST', `/api/admin/users/${id}/approve`)).status).toBe(200);
    const cookie = sessionCookie((await signIn('sam@example.com')).res);
    expect((await call(cookie, 'GET', '/api/decks')).body).toHaveLength(1);
  });

  it('work at once without mail, where nobody can confirm an address', async () => {
    close();
    start({ mail: false });
    const first = await joining(auth, db, 'cy@example.com', 'Cy', PASSWORD);
    const cookie = sessionCookie((await call(null, 'POST', first.path, first.json)).res) ?? '';
    const cy = { ...((await call(cookie, 'GET', '/api/me')).body as User), cookie };
    const deck = await deckOf(cy);
    const res = await accept(await linkTo(deck, cy), 'sam@example.com');
    expect(res.status).toBe(200);
    expect(sessionCookie(res.res)).not.toBeNull();
    // Adding by email gives a link to pass on, which Sam opens signed in.
    const other = await deckOf(cy);
    const added = await call(cy, 'POST', `/api/decks/${other}/members`, {
      email: 'sam@example.com',
      role: 'viewer',
    });
    expect(added).toMatchObject({ status: 201, body: { mailed: false } });
    const link = new URL(String(added.body?.link)).pathname.split('/').pop() ?? '';
    const sam = sessionCookie(res.res) ?? '';
    expect((await call(sam, 'GET', '/api/decks')).body).toHaveLength(1);
    expect((await call(sam, 'POST', `/api/join/${link}`)).status).toBe(200);
    expect((await call(sam, 'GET', '/api/decks')).body).toHaveLength(2);
  });
});

describe('adding someone to a deck by email', () => {
  async function person(email: string, name: string): Promise<Who> {
    const via = await joining(auth, db, email, name, PASSWORD);
    const cookie = sessionCookie((await call(null, 'POST', via.path, via.json)).res) ?? '';
    return { ...((await call(cookie, 'GET', '/api/me')).body as User), cookie };
  }
  const deckOf = async (who: Who) =>
    String((await call(who, 'POST', '/api/decks', { name: 'Harbour days' })).body?.id);
  const invite = (who: Who, deck: string, email: string, role = 'viewer') =>
    call(who, 'POST', `/api/decks/${deck}/members`, { email, role });
  const tokenIn = (email: string) => linksTo(email).at(-1)?.pathname.split('/').pop() ?? '';

  it('answers alike for an address with an account and one without, and mails an invitation', async () => {
    const ben = await person('ben@example.com', 'Ben');
    const deck = await deckOf(admin);
    const known = await invite(admin, deck, 'Ben@Example.com');
    const unknown = await invite(admin, deck, 'nobody@example.com');
    for (const res of [known, unknown]) {
      expect(res.status).toBe(201);
      expect(Object.keys(res.body ?? {}).sort()).toEqual(['invite', 'link', 'mailed']);
      expect(res.body).toMatchObject({ link: null, mailed: true });
    }
    expect(JSON.stringify(known.body)).not.toContain('Ben"');
    expect(sent.map((m) => m.to).sort()).toEqual(['ben@example.com', 'nobody@example.com']);
    // Nothing reaches Ben's list until he accepts.
    expect((await call(ben, 'GET', '/api/decks')).body).toEqual([]);
    const listed = (await call(admin, 'GET', `/api/decks/${deck}/members`)).body as {
      members: unknown[];
      invites: { email: string | null }[];
    };
    expect(listed.members).toHaveLength(1);
    expect(listed.invites.map((i) => i.email).sort()).toEqual([
      'ben@example.com',
      'nobody@example.com',
    ]);
    const joined = await call(ben, 'POST', `/api/join/${tokenIn('ben@example.com')}`);
    expect(joined).toMatchObject({ status: 200, body: { membership: { role: 'viewer' } } });
    expect((await call(ben, 'GET', '/api/decks')).body).toHaveLength(1);
  });

  it('lets the invited address make an account, counted as confirmed, that joins at once', async () => {
    const deck = await deckOf(admin);
    await invite(admin, deck, 'lou@example.com', 'editor');
    const res = await call(null, 'POST', `/api/invites/${tokenIn('lou@example.com')}`, {
      name: 'Lou',
      email: 'lou@example.com',
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(userRow('lou@example.com')).toMatchObject({ email_verified: 1, must_confirm_email: 0 });
    const decks = (await call(sessionCookie(res.res), 'GET', '/api/decks')).body as unknown as {
      membership: { role: string };
    }[];
    expect(decks.map((d) => d.membership.role)).toEqual(['editor']);
  });

  it('mails one address three invitations a day at most, and refuses a member', async () => {
    const ben = await person('ben@example.com', 'Ben');
    const deck = await deckOf(ben);
    expect((await invite(ben, deck, 'ben@example.com')).body).toMatchObject({
      code: 'already-member',
    });
    for (let i = 0; i < 3; i++) {
      expect((await invite(ben, deck, 'lou@example.com')).status).toBe(201);
    }
    expect(await invite(admin, await deckOf(admin), 'lou@example.com')).toMatchObject({
      status: 429,
      body: { code: 'invite-mails' },
    });
    expect(linksTo('lou@example.com')).toHaveLength(3);

    // Starting again gives none back; a day after the first, the address may get another.
    restart();
    clock += 23 * 3600_000;
    expect((await invite(ben, deck, 'lou@example.com')).body?.code).toBe('invite-mails');
    clock += 3600_000;
    expect((await invite(ben, deck, 'lou@example.com')).status).toBe(201);
  });

  it('counts invitations sent together, not only one after another', async () => {
    const deck = await deckOf(admin);
    const all = await Promise.all(
      Array.from({ length: 8 }, () => invite(admin, deck, 'lou@example.com')),
    );
    expect(all.filter((r) => r.status === 201)).toHaveLength(3);
    expect(linksTo('lou@example.com')).toHaveLength(3);
  });

  it('doesn’t count invitations that could not be mailed', async () => {
    const deck = await deckOf(admin);
    mailDown = true;
    for (let i = 0; i < 4; i++) {
      expect((await invite(admin, deck, 'lou@example.com')).status).toBe(502);
    }
    mailDown = false;
    expect((await invite(admin, deck, 'lou@example.com')).status).toBe(201);
  });

  it('keeps the inviter’s name and the deck’s to one line in the mail, without addresses', async () => {
    const deck = String(
      (await call(admin, 'POST', '/api/decks', { name: 'Summer\r\nBcc: x@example.com' })).body?.id,
    );
    await invite(admin, deck, 'lou@example.com');
    const mail = sent.find((m) => m.to === 'lou@example.com');
    expect(mail?.subject).not.toMatch(/[\r\n]/);
    expect(mail?.text).toContain('“Summer Bcc:”');
  });

  it('mails only so many invitations a day for one person, from all their decks and at once', async () => {
    const ben = await person('ben@example.com', 'Ben');
    const decks = [await deckOf(ben), await deckOf(ben), await deckOf(ben)];
    // Getting past it: far too many at the same moment, each to a new address, across decks.
    const rush = await Promise.all(
      Array.from({ length: INVITE_MAILS_A_DAY * 2 }, (_, i) =>
        invite(ben, decks[i % decks.length] ?? '', `guest${String(i)}@example.com`),
      ),
    );
    expect(rush.filter((r) => r.status === 201)).toHaveLength(INVITE_MAILS_A_DAY);
    expect(sent).toHaveLength(INVITE_MAILS_A_DAY);
    const refused = rush.filter((r) => r.status !== 201);
    expect(new Set(refused.map((r) => r.status))).toEqual(new Set([429]));
    expect(refused[0]?.body?.code).toBe('inviter-mails');
    expect(refused[0]?.body?.error).toContain('30 invitations by email today');

    // Nor by withdrawing invitations, deleting the deck they were for, or making a new one.
    const first = decks[0] ?? '';
    const { invites } = (await call(ben, 'GET', `/api/decks/${first}/members`)).body as {
      invites: { id: string }[];
    };
    expect(invites.length).toBeGreaterThan(0);
    for (const { id } of invites) {
      expect((await call(ben, 'DELETE', `/api/decks/${first}/invites/${id}`)).status).toBe(204);
    }
    expect((await call(ben, 'DELETE', `/api/decks/${first}`)).status).toBeLessThan(300);
    const fresh = await deckOf(ben);
    expect((await invite(ben, fresh, 'one-more@example.com')).status).toBe(429);
    expect(sent).toHaveLength(INVITE_MAILS_A_DAY);

    // Nor by waiting for the server to start again; the count is in the database.
    restart();
    clock += 23 * 3600_000;
    expect((await invite(ben, fresh, 'one-more@example.com')).status).toBe(429);
    expect(sent).toHaveLength(INVITE_MAILS_A_DAY);

    // A link to send oneself still works, and nobody else is held back.
    expect(
      (await call(ben, 'POST', `/api/decks/${fresh}/invites`, { role: 'viewer' })).status,
    ).toBe(201);
    const ida = await person('ida@example.com', 'Ida');
    expect((await invite(ida, await deckOf(ida), 'one-more@example.com')).status).toBe(201);

    // A day after the first ones, Ben may invite again.
    clock += 2 * 3600_000;
    expect((await invite(ben, fresh, 'next-day@example.com')).status).toBe(201);
  });

  it('never limits how many an admin invites', async () => {
    const deck = await deckOf(admin);
    for (let i = 0; i <= INVITE_MAILS_A_DAY; i++) {
      expect((await invite(admin, deck, `guest${String(i)}@example.com`)).status).toBe(201);
    }
    expect(sent).toHaveLength(INVITE_MAILS_A_DAY + 1);
  });

  it('counts only invitations that were mailed', async () => {
    const ben = await person('ben@example.com', 'Ben');
    const deck = await deckOf(ben);
    // Refused for the address, or by the mail server: neither uses up the day.
    for (let i = 0; i < 3; i++) await invite(ben, deck, 'lou@example.com');
    for (let i = 0; i < 5; i++) {
      expect((await invite(ben, deck, 'lou@example.com')).body?.code).toBe('invite-mails');
    }
    mailDown = true;
    for (let i = 0; i < INVITE_MAILS_A_DAY; i++) {
      expect((await invite(ben, deck, 'max@example.com')).status).toBe(502);
    }
    mailDown = false;
    for (let i = 3; i < INVITE_MAILS_A_DAY; i++) {
      expect((await invite(ben, deck, `guest${String(i)}@example.com`)).status).toBe(201);
    }
    expect((await invite(ben, deck, 'max@example.com')).body?.code).toBe('inviter-mails');
  });
});

describe('password links by mail', () => {
  const ask = (ip = '203.0.113.1') =>
    app.request('/api/auth/request-password-reset', {
      method: 'POST',
      headers: {
        origin: BASE.origin,
        'content-type': 'application/json',
        'x-forwarded-for': ip,
      },
      body: JSON.stringify({ email: 'Cy@example.com' }),
    });
  const mailed = () => sent.filter((m) => m.to === 'cy@example.com');
  beforeEach(() => {
    db.run(sql`update users set email_verified = 1 where email = 'cy@example.com'`);
    sent = [];
  });

  it('reach one address three times an hour, answering alike after that', async () => {
    const answers = [];
    for (let i = 0; i < 5; i++) answers.push(await ask());
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200, 200]);
    expect(await answers[4]?.json()).toEqual(await answers[0]?.json());
    expect(mailed()).toHaveLength(3);
  });

  it('are counted in the database: starting again gives none back, an hour does', async () => {
    for (let i = 0; i < 3; i++) await ask();
    restart();
    clock += 59 * 60_000;
    await ask();
    expect(mailed()).toHaveLength(3);
    clock += 60_000;
    await ask();
    expect(mailed()).toHaveLength(4);
  });

  it('still work when a stranger asked for them all: the address was sent every one', async () => {
    for (let i = 0; i < 5; i++) await ask(`203.0.113.${String(i + 1)}`);
    const tokens = linksTo('cy@example.com').map((l) => l.searchParams.get('token'));
    expect(tokens).toHaveLength(3);
    for (const token of tokens) {
      expect((await call(null, 'POST', '/api/password-link', { token })).body).toEqual({
        works: true,
      });
    }
  });

  it('aren’t used up by asks that Better Auth refuses', async () => {
    const refused = vi
      .spyOn(auth, 'handler')
      .mockImplementation(() => Promise.resolve(new Response('{}', { status: 429 })));
    for (let i = 0; i < 5; i++) expect((await ask()).status).toBe(429);
    refused.mockRestore();
    await ask('203.0.113.2');
    expect(mailed()).toHaveLength(1);
  });

  it('leave no address behind in the counts, only a keyed hash', async () => {
    await ask();
    const kept = db.all<{ key: string }>(sql`select key from attempts`);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.key).toMatch(/^h1:[0-9a-f]{64}$/);
  });
});

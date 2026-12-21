// Personal access tokens (M29): made in the account screen, sent as `Authorization: Bearer …` by
// scripts, dashboards and e-ink frames. A token acts as its owner with an ordinary user's rights,
// read-only or read and write, and never reaches the account, its tokens or a deck's webhook.

import { randomBytes } from 'node:crypto';

import { TokenCreateSchema, type TokenScope } from '@daymark/core';
import {
  authenticateToken,
  createToken,
  listTokens,
  rehashToken,
  revokeToken,
  type Db,
  type User,
} from '@daymark/db';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';

import type { TokenHasher } from './secrets';

type Env = { Variables: { user: User } };

/** Every token starts with this, so a leaked one is easy to recognise and search for. */
export const TOKEN_PREFIX = 'dmk_';
/** How many tokens one person may keep. */
export const MAX_TOKENS = 50;

/** A new token: the prefix and 24 random bytes. */
export const newToken = () => `${TOKEN_PREFIX}${randomBytes(24).toString('base64url')}`;

/**
 * The token in an `Authorization: Bearer` header: `null` when there is no such header, `''` when
 * the header is there but holds no token (refused like a wrong one).
 */
export function bearerToken(c: Context): string | null {
  const header = c.req.header('authorization');
  if (header === undefined) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match?.[1] ?? '';
}

/** Answers for a token that doesn't work: it was never made, ran out or was revoked. */
export const invalidToken = (c: Context) => {
  c.header('WWW-Authenticate', 'Bearer error="invalid_token"');
  return c.json({ error: 'That token doesn’t work: it may have run out or been revoked' }, 401);
};

/**
 * The person a token acts for, with an ordinary user's rights whatever their role. A token stored
 * before M42 (a plain SHA-256) or under an older secret still works, and is stored peppered with
 * the current one from then on.
 */
export async function tokenUser(
  db: Db,
  hashToken: TokenHasher,
  token: string,
  now: Date,
): Promise<{ user: User; scope: TokenScope } | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const hash = await hashToken(token);
  let found = authenticateToken(db, hash.current, now);
  for (const earlier of hash.earlier) {
    if (found) break;
    found = authenticateToken(db, earlier, now);
    if (found) rehashToken(db, earlier, hash.current);
  }
  return found && { user: { ...found.user, role: 'user' }, scope: found.scope };
}

/** What a token may never reach, whatever its scope: they stay with a signed-in session. */
const SESSION_ONLY = [
  /^\/api\/account(\/|$)/,
  /^\/api\/tokens(\/|$)/,
  // A phone signs in with a session (M49), never with another token.
  /^\/api\/app\/authorize$/,
  /^\/api\/decks\/[^/]+\/webhook(\/|$)/,
  // Who is on a deck, and joining one (M23): sharing is done by a person, not a script.
  /^\/api\/decks\/[^/]+\/(members|invites)(\/|$)/,
  /^\/api\/join(\/|$)/,
  // Reports (M38) come from a person signed in, one each.
  /^\/api\/reports(\/|$)/,
  // Greetings and reactions (M32) are a person's own words, never a script's.
  /^\/api\/guestbook(\/|$)/,
  // Photos from guests (M33) likewise: a person's own, uploaded from the management app.
  /^\/api\/guest-photos(\/|$)/,
  // Import (M39) reads links on the server; a script adds moments through the events API.
  /^\/api\/import(\/|$)/,
];

/** What a person keeps here and how much room is left: the Android app shows it. */
const USAGE = '/api/account/usage';
const UNLOCK = '/api/account/unlock';
const UNLOCK_PLAY = '/api/account/unlock/play';

/** Whether a token of `scope` may make this request; `read` only looks. */
export function tokenMayReach(scope: TokenScope, method: string, path: string): boolean {
  if (path === USAGE) return method === 'GET' || method === 'HEAD';
  // The Android app shows the unlock and hands in what Google Play sold (M52).
  if (path === UNLOCK) return method === 'GET' || method === 'HEAD';
  if (path === UNLOCK_PLAY) return method === 'POST' && scope === 'write';
  if (SESSION_ONLY.some((pattern) => pattern.test(path))) return false;
  return scope === 'write' || method === 'GET' || method === 'HEAD';
}

/** The account screen's token list: make, list and revoke a person's own tokens. */
export function tokenApi({
  db,
  body,
  now,
  hashToken,
}: {
  db: Db;
  hashToken: TokenHasher;
  body: <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;
  now: () => number;
}) {
  const api = new Hono<Env>();
  api.get('/tokens', (c) => c.json(listTokens(db, c.get('user').id)));
  api.post('/tokens', async (c) => {
    const input = await body(c, TokenCreateSchema);
    const me = c.get('user').id;
    if (listTokens(db, me).filter((t) => !t.app).length >= MAX_TOKENS) {
      throw new HTTPException(409, {
        message: `Revoke a token first: ${String(MAX_TOKENS)} is the most`,
      });
    }
    const secret = newToken();
    const t = now();
    const token = createToken(db, me, {
      name: input.name,
      scope: input.scope,
      tokenHash: (await hashToken(secret)).current,
      prefix: secret.slice(0, TOKEN_PREFIX.length + 4),
      expiresAt:
        input.expiresInDays === null ? null : new Date(t + input.expiresInDays * 86_400_000),
    });
    // The token itself is in this answer only; afterwards only its hash exists.
    c.header('Cache-Control', 'no-store');
    return c.json({ token, secret }, 201);
  });
  api.delete('/tokens/:id', (c) => {
    if (!revokeToken(db, c.get('user').id, c.req.param('id'))) {
      throw new HTTPException(404, { message: 'Not found' });
    }
    return c.body(null, 204);
  });
  return api;
}

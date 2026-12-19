// Queries for personal access tokens and the Android app's sign-ins.
import type { ApiToken, TokenScope } from '@daymark/core';
import { and, desc, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';

import type { Db } from './db';
import { apiTokens, appCodes, users } from './schema';
import type { User } from './users';

/** How long the app stays signed in unused (M49); see docs/brief.md. */
export const APP_IDLE_MS = 90 * 86_400_000;
/** The most phones one person keeps signed in; the one used longest ago goes first. */
const MAX_APPS = 20;

type Row = typeof apiTokens.$inferSelect;
const toToken = (row: Row): ApiToken => ({
  id: row.id,
  name: row.name,
  scope: row.scope,
  ...(row.kind === 'app' ? { app: true as const } : {}),
  prefix: row.prefix,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt?.toISOString() ?? null,
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
});

/** Stores a new token for its owner; the caller keeps the token and passes only its hash. */
export function createToken(
  db: Db,
  userId: string,
  input: {
    name: string;
    scope: TokenScope;
    tokenHash: string;
    prefix: string;
    expiresAt: Date | null;
    kind?: 'personal' | 'app';
  },
): ApiToken {
  const row = db
    .insert(apiTokens)
    .values({ id: crypto.randomUUID(), userId, ...input })
    .returning()
    .get();
  return toToken(row);
}

/** A person's own tokens, newest first; expired ones stay listed until revoked. */
export function listTokens(db: Db, userId: string): ApiToken[] {
  return db
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .orderBy(desc(apiTokens.createdAt))
    .all()
    .map(toToken);
}

/** Revokes one of a person's own tokens; `false` when they have none by that id. */
export function revokeToken(db: Db, userId: string, id: string): boolean {
  const gone = db
    .delete(apiTokens)
    .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId)))
    .returning({ id: apiTokens.id })
    .all();
  return gone.length > 0;
}

/**
 * The person and scope behind a token's hash, or `null` when there is no such token, it has run
 * out, or its owner is disabled. Notes when it was used, at most once a minute.
 */
export function authenticateToken(
  db: Db,
  tokenHash: string,
  now: Date,
): { user: User; scope: TokenScope } | null {
  const row = db
    .select({ token: apiTokens, user: users })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(
      and(
        eq(apiTokens.tokenHash, tokenHash),
        or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
      ),
    )
    .get();
  if (!row) return null;
  const { token, user } = row;
  // A disabled person's tokens stop with their sessions.
  if (user.banned) return null;
  if (!token.lastUsedAt || now.getTime() - token.lastUsedAt.getTime() > 60_000) {
    db.update(apiTokens)
      .set({
        lastUsedAt: now,
        // The app stays signed in while it is used (M49); a personal token's end never moves.
        ...(token.kind === 'app' ? { expiresAt: new Date(now.getTime() + APP_IDLE_MS) } : {}),
      })
      .where(eq(apiTokens.id, token.id))
      .run();
  }
  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role === 'admin' ? 'admin' : 'user',
    },
    scope: token.scope,
  };
}

/**
 * Replaces a token's stored hash: a token stored before M42 as a plain SHA-256 is kept from its
 * first use on as the peppered hash (apps/server/src/secrets.ts).
 */
export function rehashToken(db: Db, from: string, to: string): void {
  db.update(apiTokens).set({ tokenHash: to }).where(eq(apiTokens.tokenHash, from)).run();
}

// Signing in to the Android app (M49).

/** Keeps a one-time code; codes that ran out go at the same time. */
export function createAppCode(
  db: Db,
  input: { codeHash: string; userId: string; challenge: string; expiresAt: Date },
  now: Date,
): void {
  db.delete(appCodes).where(lte(appCodes.expiresAt, now)).run();
  db.insert(appCodes).values(input).run();
}

/**
 * Uses a code up and says whose it was, in one statement, so two requests never both get it.
 * `null` when there is no such code, it ran out, or its person is disabled.
 */
export function takeAppCode(
  db: Db,
  codeHash: string,
  now: Date,
): { userId: string; challenge: string } | null {
  const [code] = db.delete(appCodes).where(eq(appCodes.codeHash, codeHash)).returning().all();
  if (!code || code.expiresAt <= now) return null;
  const user = db
    .select({ banned: users.banned })
    .from(users)
    .where(eq(users.id, code.userId))
    .get();
  return user && !user.banned ? { userId: code.userId, challenge: code.challenge } : null;
}

/** Makes room for one more phone: drops what ran out, then the ones used longest ago. */
export function trimAppSignIns(db: Db, userId: string, now: Date): void {
  const mine = and(eq(apiTokens.userId, userId), eq(apiTokens.kind, 'app'));
  db.delete(apiTokens)
    .where(and(mine, lte(apiTokens.expiresAt, now)))
    .run();
  const used = (row: Row) => (row.lastUsedAt ?? row.createdAt).getTime();
  const extra = db
    .select()
    .from(apiTokens)
    .where(mine)
    .all()
    .sort((a, b) => used(b) - used(a))
    .slice(MAX_APPS - 1)
    .map((row) => row.id);
  if (extra.length > 0) db.delete(apiTokens).where(inArray(apiTokens.id, extra)).run();
}

/** Signs one phone out by its token's hashes; a personal token is never ended this way. */
export function endAppSignIn(db: Db, hashes: string[]): boolean {
  const gone = db
    .delete(apiTokens)
    .where(and(inArray(apiTokens.tokenHash, hashes), eq(apiTokens.kind, 'app')))
    .returning({ id: apiTokens.id })
    .all();
  return gone.length > 0;
}

/** Signs a person out of the app on every phone, as their other sessions end. */
export function endAppSignIns(db: Db, userId: string): void {
  db.delete(apiTokens)
    .where(and(eq(apiTokens.userId, userId), eq(apiTokens.kind, 'app')))
    .run();
  db.delete(appCodes).where(eq(appCodes.userId, userId)).run();
}

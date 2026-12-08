// Queries for personal access tokens.
import type { ApiToken, TokenScope } from '@daymark/core';
import { and, desc, eq, gt, isNull, or } from 'drizzle-orm';

import type { Db } from './db';
import { apiTokens, users } from './schema';
import type { User } from './users';

type Row = typeof apiTokens.$inferSelect;
const toToken = (row: Row): ApiToken => ({
  id: row.id,
  name: row.name,
  scope: row.scope,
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
    db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, token.id)).run();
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

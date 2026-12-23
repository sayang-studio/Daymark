// Counts that hold something back for a while (M51): tries at a password, mails to one address or
// through one person. Kept here and not in memory, so a server that starts again, or a Durable
// Object that slept, gives none back. The caller hashes the key: it may name an address.
import { and, eq, gt, gte, lt, lte, sql } from 'drizzle-orm';

import type { Db } from './db';
import { attempts } from './schema';

/**
 * Counts one under `key`, or answers `false` when `limit` were counted in the window the first one
 * opened. One statement checks and counts, so requests at the same moment can't share the last.
 */
export function takeAttempt(
  db: Db,
  key: string,
  { limit, windowMs, now }: { limit: number; windowMs: number; now: Date },
): boolean {
  // Every key's, so the table holds only what still counts; what is left below is in its window.
  db.delete(attempts).where(lte(attempts.until, now)).run();
  const counted = db
    .insert(attempts)
    .values({ key, count: 1, until: new Date(now.getTime() + windowMs) })
    .onConflictDoUpdate({
      target: attempts.key,
      set: { count: sql`${attempts.count} + 1` },
      setWhere: lt(attempts.count, limit),
    })
    .returning({ count: attempts.count })
    .all();
  return counted.length > 0;
}

/** Whether `limit` were counted under `key` and its window hasn't ended; counts nothing. */
export function attemptsSpent(
  db: Db,
  key: string,
  { limit, now }: { limit: number; now: Date },
): boolean {
  return !!db
    .select({ key: attempts.key })
    .from(attempts)
    .where(and(eq(attempts.key, key), gte(attempts.count, limit), gt(attempts.until, now)))
    .get();
}

/** Gives one back, when what was counted beforehand came to nothing. */
export function releaseAttempt(db: Db, key: string): void {
  db.update(attempts)
    .set({ count: sql`${attempts.count} - 1` })
    .where(and(eq(attempts.key, key), gt(attempts.count, 0)))
    .run();
}

/** Forgets every one counted under a key. */
export function clearAttempts(db: Db, key: string): void {
  db.delete(attempts).where(eq(attempts.key, key)).run();
}

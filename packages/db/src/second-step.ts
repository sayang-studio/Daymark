// Passkeys and codes from an authenticator app (M31): what an account has, and the admin's reset.
// Better Auth writes these tables itself; Daymark only reads them and clears them on a reset.
import { and, asc, eq, gt } from 'drizzle-orm';

import type { Db } from './db';
import { passkeys, sessions, twoFactors, users } from './schema';

/** What someone signs in with besides their password. */
export type SecondStep = {
  /** A code from an authenticator app, confirmed. */
  app: boolean;
  passkeys: number;
};

export function secondStepOf(db: Db, userId: string): SecondStep {
  const row = db
    .select({ app: users.twoFactorEnabled })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  const keys = db
    .select({ id: passkeys.id })
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .all();
  return { app: !!row?.app, passkeys: keys.length };
}

/** Everyone's second step at once, for the admins' People list. */
export function secondSteps(db: Db): Map<string, SecondStep> {
  const result = new Map<string, SecondStep>();
  for (const row of db.select({ id: users.id, app: users.twoFactorEnabled }).from(users).all()) {
    result.set(row.id, { app: row.app, passkeys: 0 });
  }
  for (const key of db.select({ userId: passkeys.userId }).from(passkeys).all()) {
    const entry = result.get(key.userId);
    if (entry) entry.passkeys += 1;
  }
  return result;
}

/**
 * How many recovery codes someone has left, from the stored list of hashes; `null` without a
 * confirmed authenticator app.
 */
export function recoveryCodesLeft(db: Db, userId: string): number | null {
  const row = db
    .select({ codes: twoFactors.backupCodes, verified: twoFactors.verified })
    .from(twoFactors)
    .innerJoin(users, eq(users.id, twoFactors.userId))
    .where(and(eq(twoFactors.userId, userId), eq(users.twoFactorEnabled, true)))
    .get();
  if (!row?.verified) return null;
  try {
    const list: unknown = JSON.parse(row.codes);
    return Array.isArray(list) ? list.length : 0;
  } catch {
    return 0;
  }
}

/**
 * An admin's reset (M31): turns off the authenticator app and removes every passkey, so the
 * password alone signs in again. Says what there was.
 */
export function clearSecondStep(db: Db, userId: string): SecondStep {
  const had = secondStepOf(db, userId);
  db.transaction((tx) => {
    tx.delete(twoFactors).where(eq(twoFactors.userId, userId)).run();
    tx.delete(passkeys).where(eq(passkeys.userId, userId)).run();
    tx.update(users).set({ twoFactorEnabled: false }).where(eq(users.id, userId)).run();
  });
  return had;
}

/** Counts a session as more than a password, such as one in which a passkey was just added. */
export function markSecondStep(db: Db, sessionId: string): void {
  db.update(sessions).set({ secondStep: true }).where(eq(sessions.id, sessionId)).run();
}

/**
 * Lets every open session keep working when an admin begins to require a second step: people are
 * asked at their next sign-in, never in the middle of one.
 */
export function keepOpenSessions(db: Db, now: Date): void {
  db.update(sessions)
    .set({ secondStep: true })
    .where(and(eq(sessions.secondStep, false), gt(sessions.expiresAt, now)))
    .run();
}

/** Someone's passkeys for their account screen, oldest first: names and dates, no keys. */
export function listPasskeys(db: Db, userId: string) {
  return db
    .select({
      id: passkeys.id,
      name: passkeys.name,
      createdAt: passkeys.createdAt,
      backedUp: passkeys.backedUp,
    })
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .orderBy(asc(passkeys.createdAt), asc(passkeys.id))
    .all();
}

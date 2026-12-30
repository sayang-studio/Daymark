// Queries for people's accounts.
import {
  DEFAULT_SETTINGS,
  InstanceSettingsSchema,
  type InstanceSettings,
  type SettingsPatch,
  type UserRole,
} from '@daymark/core';
import { and, asc, count, eq, isNull, or, sql } from 'drizzle-orm';

import type { Db } from './client';
import { accounts, decks, sessions, settings, users } from './schema';
import { secondSteps, type SecondStep } from './second-step';
import { providersByUser } from './sign-up';

export type User = { id: string; email: string; name: string; role: UserRole };

export function createUser(db: Db, input: { email: string; name: string; role: UserRole }): User {
  const row = db
    .insert(users)
    .values({
      id: crypto.randomUUID(),
      email: input.email.trim().toLowerCase(),
      name: input.name,
      role: input.role,
    })
    .returning()
    .get();
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

/** How many accounts exist; none means the instance still needs its first owner. */
export function countUsers(db: Db): number {
  return db.select({ n: count() }).from(users).get()?.n ?? 0;
}

/**
 * How many admins can sign in: not disabled, nor still to confirm their address (M35). The last one
 * may not be removed, disabled or demoted.
 */
export function countAdmins(db: Db): number {
  return (
    db
      .select({ n: count() })
      .from(users)
      .where(
        and(
          eq(users.role, 'admin'),
          or(isNull(users.banned), eq(users.banned, false)),
          or(eq(users.mustConfirmEmail, false), eq(users.emailVerified, true)),
        ),
      )
      .get()?.n ?? 0
  );
}

/** The email of the only account, or `null` unless there is exactly one; for single-owner sign-in. */
export function soleUserEmail(db: Db): string | null {
  const rows = db.select({ email: users.email }).from(users).limit(2).all();
  return rows.length === 1 ? (rows[0]?.email ?? null) : null;
}

export function getUser(db: Db, id: string): (User & { disabled: boolean }) | null {
  const row = db.select().from(users).where(eq(users.id, id)).get();
  return row
    ? { id: row.id, email: row.email, name: row.name, role: row.role, disabled: !!row.banned }
    : null;
}

const KEY = 'instance';

/** The instance's settings; fields a stored row lacks (from an older version) take defaults. */
export function getSettings(db: Db): InstanceSettings {
  const row = db.select().from(settings).where(eq(settings.key, KEY)).get();
  const stored = typeof row?.value === 'object' ? row.value : {};
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  const parsed = InstanceSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export function updateSettings(db: Db, patch: SettingsPatch): InstanceSettings {
  const next = InstanceSettingsSchema.parse({ ...getSettings(db), ...patch });
  db.insert(settings)
    .values({ key: KEY, value: next })
    .onConflictDoUpdate({ target: settings.key, set: { value: next } })
    .run();
  return next;
}

const SWEPT = 'sweptAt';

/** When uploads nothing shows were last swept (M46), in milliseconds; 0 when they never were. */
export function getSweptAt(db: Db): number {
  const row = db.select().from(settings).where(eq(settings.key, SWEPT)).get();
  return typeof row?.value === 'number' ? row.value : 0;
}

export function setSweptAt(db: Db, at: number): void {
  db.insert(settings)
    .values({ key: SWEPT, value: at })
    .onConflictDoUpdate({ target: settings.key, set: { value: at } })
    .run();
}

/** One person on the admin's users list (M21). */
export type UserSummary = User & {
  disabled: boolean;
  /** What they sign in with besides a password (M31). */
  secondStep: SecondStep;
  /** Whether the address is confirmed, and where a self sign-up stands (M35). */
  emailConfirmed: boolean;
  mustConfirmEmail: boolean;
  awaitingApproval: boolean;
  /** Whether it has a password, and the providers it signs in with (M35). */
  password: boolean;
  providers: string[];
  decks: number;
  /** The one-time unlock (M52): bought, given by an admin, kept from before, or not. */
  unlocked: 'paid' | 'granted' | 'kept' | null;
  lastSignInAt: Date | null;
  createdAt: Date;
};

/** Everyone with an account and how many decks each has, oldest account first; for admins. */
export function listUsers(db: Db): UserSummary[] {
  const deckCount = db
    .select({ ownerId: decks.ownerId, n: count().as('n') })
    .from(decks)
    .groupBy(decks.ownerId)
    .as('deck_count');
  const steps = secondSteps(db);
  const ways = providersByUser(db);
  return db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      banned: users.banned,
      lastSignInAt: users.lastSignInAt,
      createdAt: users.createdAt,
      emailConfirmed: users.emailVerified,
      mustConfirmEmail: users.mustConfirmEmail,
      awaitingApproval: users.awaitingApproval,
      unlocked: users.unlocked,
      decks: sql<number>`coalesce(${deckCount.n}, 0)`,
    })
    .from(users)
    .leftJoin(deckCount, eq(deckCount.ownerId, users.id))
    .orderBy(asc(users.createdAt), asc(users.email))
    .all()
    .map(({ banned, ...row }) => ({
      ...row,
      decks: Number(row.decks),
      disabled: !!banned,
      secondStep: steps.get(row.id) ?? { app: false, passkeys: 0 },
      password: ways.get(row.id)?.password ?? false,
      providers: ways.get(row.id)?.providers ?? [],
    }));
}

/** The users list's row for one person, or `null`. */
export function getUserSummary(db: Db, id: string): UserSummary | null {
  return listUsers(db).find((u) => u.id === id) ?? null;
}

/** Remembers when someone last started a session. */
export function markSignedIn(db: Db, userId: string, at: Date): void {
  db.update(users).set({ lastSignInAt: at }).where(eq(users.id, userId)).run();
}

/** The account for an email, compared without case, or `null`. */
export function findUserIdByEmail(db: Db, email: string): string | null {
  const row = db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()))
    .get();
  return row?.id ?? null;
}

/** Whether an account exists for an email, compared without case. */
export function emailTaken(db: Db, email: string): boolean {
  const row = db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()))
    .get();
  return !!row;
}

/**
 * Swaps an account's password hash for the same password at a higher cost (M46), only while the
 * old hash is still stored: a password changed meanwhile wins.
 */
export function upgradeAccountPassword(db: Db, from: string, to: string): void {
  db.update(accounts).set({ password: to }).where(eq(accounts.password, from)).run();
}

/**
 * Sets someone's password hash from the server's own command line (M46), adding a password to an
 * account made without one, and ends every session they had. Returns false for no such person.
 */
export function resetAccountPassword(db: Db, email: string, hash: string, now: Date): boolean {
  const user = db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()))
    .get();
  if (!user) return false;
  db.transaction((tx) => {
    const credential = tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.userId, user.id), eq(accounts.providerId, 'credential')))
      .get();
    if (credential) {
      tx.update(accounts)
        .set({ password: hash, updatedAt: now })
        .where(eq(accounts.id, credential.id))
        .run();
    } else {
      tx.insert(accounts)
        .values({
          id: crypto.randomUUID(),
          userId: user.id,
          accountId: user.id,
          providerId: 'credential',
          password: hash,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
    tx.delete(sessions).where(eq(sessions.userId, user.id)).run();
  });
  return true;
}

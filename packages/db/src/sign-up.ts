// Joining on one's own (M35): confirming an email, waiting for an admin's approval, and the ways
// an account signs in (a password, Google, Facebook, GitHub). Better Auth writes `accounts`;
// Daymark reads it here and keeps the joining state on `users`.
import { and, asc, eq, isNotNull, isNull, lt, ne } from 'drizzle-orm';

import type { Db } from './db';
import { madeByAnOwner } from './invites';
import { addOrRaise } from './members';
import { accounts, invites, users } from './schema';

/** Where someone stands before their account works. */
export type JoinState = {
  emailConfirmed: boolean;
  /** Signed up on their own and hasn't opened the link mailed to them yet: can't sign in. */
  mustConfirmEmail: boolean;
  /** Signed up while registration asked for approval, and no admin has given it: can't sign in. */
  awaitingApproval: boolean;
};

export function joinStateOf(db: Db, userId: string): JoinState | null {
  const row = db
    .select({
      emailConfirmed: users.emailVerified,
      mustConfirmEmail: users.mustConfirmEmail,
      awaitingApproval: users.awaitingApproval,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  return row ?? null;
}

/**
 * Forgets an account someone made by themselves for this address and never confirmed (M35), so a
 * new sign-up starts it again with its own password. Such an account never had a session, so it
 * holds nothing; without this, whoever signed up first with someone else's address would keep a
 * password that the owner's later confirmation would make work. A deck's link it was made from
 * opens again, as nobody joined by it yet.
 */
export function forgetUnconfirmed(db: Db, email: string): boolean {
  return db.transaction((tx) => {
    const waiting = tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.email, email.trim().toLowerCase()),
          eq(users.mustConfirmEmail, true),
          eq(users.emailVerified, false),
        ),
      )
      .get();
    if (!waiting) return false;
    tx.update(invites)
      .set({ usedAt: null, usedBy: null })
      .where(and(eq(invites.usedBy, waiting.id), isNotNull(invites.deckId)))
      .run();
    tx.delete(users).where(eq(users.id, waiting.id)).run();
    return true;
  });
}

/** How long a sign-up nobody confirmed is kept: the address may be someone else's. */
export const UNCONFIRMED_MS = 7 * 24 * 3600_000;

/** Someone asked for the confirmation again: their sign-up is kept another `UNCONFIRMED_MS`. */
export function renewUnconfirmed(db: Db, email: string, now: number): void {
  db.update(users)
    .set({ updatedAt: new Date(now) })
    .where(
      and(
        eq(users.email, email.trim().toLowerCase()),
        eq(users.mustConfirmEmail, true),
        eq(users.emailVerified, false),
      ),
    )
    .run();
}

/**
 * Forgets the accounts people made by themselves and didn't confirm within `UNCONFIRMED_MS` (M35)
 * of signing up or asking for the link again. They never had a session, so they hold nothing. One
 * made an admin meanwhile stays: a Daymark left without anyone is open to whoever comes next.
 * Returns how many went.
 */
export function sweepUnconfirmed(db: Db, now: number): number {
  const waiting = db
    .select({ email: users.email })
    .from(users)
    .where(
      and(
        eq(users.mustConfirmEmail, true),
        eq(users.emailVerified, false),
        eq(users.role, 'user'),
        isNull(users.lastSignInAt),
        lt(users.updatedAt, new Date(now - UNCONFIRMED_MS)),
      ),
    )
    .all();
  return waiting.filter(({ email }) => forgetUnconfirmed(db, email)).length;
}

/** Sets how a new account joins; Better Auth made the row, Daymark marks it right after. */
export function markJoining(
  db: Db,
  userId: string,
  state: { mustConfirmEmail: boolean; awaitingApproval: boolean },
): void {
  db.update(users).set(state).where(eq(users.id, userId)).run();
}

/**
 * Once an address is confirmed, the account no longer waits for it, and joins the deck whose link
 * it was made from, while whoever made the link is still an owner there. Only the first time: a
 * later confirmation never brings back someone who left.
 */
export function emailConfirmed(db: Db, userId: string): void {
  db.transaction((tx) => {
    const waited = tx
      .update(users)
      .set({ mustConfirmEmail: false })
      .where(and(eq(users.id, userId), eq(users.mustConfirmEmail, true)))
      .returning({ id: users.id })
      .all();
    if (waited.length === 0) return;
    const links = tx
      .select({ deckId: invites.deckId, role: invites.deckRole })
      .from(invites)
      .where(and(eq(invites.usedBy, userId), isNotNull(invites.deckId), madeByAnOwner))
      .all();
    for (const { deckId, role } of links) {
      if (deckId) addOrRaise(tx, deckId, userId, role ?? 'viewer');
    }
  });
}

/** An admin lets someone in who waited for approval; `false` when they weren't waiting. */
export function approveUser(db: Db, userId: string): boolean {
  const changed = db
    .update(users)
    .set({ awaitingApproval: false })
    .where(and(eq(users.id, userId), eq(users.awaitingApproval, true)))
    .returning({ id: users.id })
    .all();
  return changed.length > 0;
}

/** A provider an account signs in with, for the account screen: `id` is the link's own. */
export type LinkedProvider = { id: string; providerId: string; linkedAt: Date | null };

/** How an account signs in: whether it has a password, and its providers, oldest first. */
export function signInAccounts(
  db: Db,
  userId: string,
): { password: boolean; providers: LinkedProvider[] } {
  const rows = db
    .select({
      id: accounts.id,
      providerId: accounts.providerId,
      password: accounts.password,
      linkedAt: accounts.createdAt,
    })
    .from(accounts)
    .where(eq(accounts.userId, userId))
    .orderBy(asc(accounts.createdAt))
    .all();
  return {
    password: rows.some((r) => r.providerId === 'credential' && !!r.password),
    providers: rows
      .filter((r) => r.providerId !== 'credential')
      .map(({ id, providerId, linkedAt }) => ({ id, providerId, linkedAt })),
  };
}

/**
 * Unlinks one of someone's providers, never their password and never their last way in; says
 * why not otherwise.
 */
export function unlinkProvider(
  db: Db,
  userId: string,
  linkId: string,
): 'unlinked' | 'not-found' | 'last-way-in' {
  const ways = signInAccounts(db, userId);
  if (!ways.providers.some((p) => p.id === linkId)) return 'not-found';
  if (!ways.password && ways.providers.length <= 1) return 'last-way-in';
  db.delete(accounts)
    .where(
      and(
        eq(accounts.id, linkId),
        eq(accounts.userId, userId),
        ne(accounts.providerId, 'credential'),
      ),
    )
    .run();
  return 'unlinked';
}

/** Whether an account has a password; accounts made through a provider or a link have none. */
export function hasPassword(db: Db, userId: string): boolean {
  return signInAccounts(db, userId).password;
}

/** Everyone's providers at once, for the admins' People list. */
export function providersByUser(db: Db): Map<string, { password: boolean; providers: string[] }> {
  const result = new Map<string, { password: boolean; providers: string[] }>();
  const rows = db
    .select({ userId: accounts.userId, providerId: accounts.providerId, pw: accounts.password })
    .from(accounts)
    .orderBy(asc(accounts.createdAt))
    .all();
  for (const row of rows) {
    const entry = result.get(row.userId) ?? { password: false, providers: [] };
    if (row.providerId === 'credential') entry.password ||= !!row.pw;
    else entry.providers.push(row.providerId);
    result.set(row.userId, entry);
  }
  return result;
}

/** Drops provider tokens Daymark never uses (M35): it signs people in, nothing more. */
export function forgetProviderTokens(db: Db): void {
  db.update(accounts)
    .set({ accessToken: null, refreshToken: null, idToken: null })
    .where(ne(accounts.providerId, 'credential'))
    .run();
}

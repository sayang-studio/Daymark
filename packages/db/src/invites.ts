// Queries for invitations, to the instance and to a deck.
import type { DeckRole, UserRole } from '@daymark/core';
import { and, asc, count, eq, gt, isNull, lte, or, sql, type SQL } from 'drizzle-orm';

import type { Db } from './db';
import { inviteMails, invites } from './schema';

export type Invite = {
  id: string;
  email: string | null;
  role: UserRole;
  createdAt: Date;
  expiresAt: Date;
  /** For a deck invitation (M23): the deck and the role it gives there. */
  deckId: string | null;
  deckRole: DeckRole | null;
};

type Row = typeof invites.$inferSelect;
const toInvite = (row: Row): Invite => ({
  id: row.id,
  email: row.email,
  role: row.role,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt,
  deckId: row.deckId,
  deckRole: row.deckRole,
});

/** Stores a new invitation; the caller keeps the token and passes only its hash. */
export function createInvite(
  db: Db,
  input: {
    tokenHash: string;
    email: string | null;
    role: UserRole;
    createdBy: string;
    expiresAt: Date;
  },
): Invite {
  const row = db
    .insert(invites)
    .values({ id: crypto.randomUUID(), ...input })
    .returning()
    .get();
  return toInvite(row);
}

/**
 * A deck's link (M23) works only while the person who made it is still an owner of the deck:
 * removing, demoting or deleting them closes their links too.
 */
const ownersLink = sql`(${invites.deckId} IS NULL OR EXISTS (SELECT 1 FROM deck_members m WHERE m.deck_id = ${invites.deckId} AND m.user_id = ${invites.createdBy} AND m.role = 'owner'))`;

/** Disabling an account closes its links as well, an admin's too, until it is enabled again. */
export const madeByAnOwner = sql`${ownersLink} AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = ${invites.createdBy} AND coalesce(u.banned, 0) = 1)`;

export const open = (now: Date) =>
  and(isNull(invites.usedAt), gt(invites.expiresAt, now), madeByAnOwner);

/**
 * What the lists show: also the links of a disabled account, which work again if it is enabled, so
 * someone else can withdraw them.
 */
export const listed = (now: Date, orUsed?: SQL) =>
  and(or(and(isNull(invites.usedAt), gt(invites.expiresAt, now)), orUsed), ownersLink);

/** Admins' invitations nobody has accepted yet and that haven't run out, oldest first. */
export function listOpenInvites(db: Db, now: Date): Invite[] {
  return db
    .select()
    .from(invites)
    .where(and(listed(now), isNull(invites.deckId)))
    .orderBy(asc(invites.createdAt))
    .all()
    .map(toInvite);
}

/** The open invitation behind a token's hash, or `null` when it is used, withdrawn or too old. */
export function findOpenInvite(db: Db, tokenHash: string, now: Date): Invite | null {
  const row = db
    .select()
    .from(invites)
    .where(and(eq(invites.tokenHash, tokenHash), open(now)))
    .get();
  return row ? toInvite(row) : null;
}

/**
 * Marks an open invitation used and returns it, or `null` when someone else got there first: the
 * single update makes accepting it twice impossible.
 */
export function claimInvite(db: Db, tokenHash: string, now: Date): Invite | null {
  const row = db
    .update(invites)
    .set({ usedAt: now })
    .where(and(eq(invites.tokenHash, tokenHash), open(now)))
    .returning()
    .get();
  return row ? toInvite(row) : null;
}

/** Records who accepted an invitation, once their account exists. */
export function finishInvite(db: Db, id: string, userId: string): void {
  db.update(invites).set({ usedBy: userId }).where(eq(invites.id, id)).run();
}

/** Opens a claimed invitation again, when making the account failed after claiming it. */
export function releaseInvite(db: Db, id: string): void {
  db.update(invites)
    .set({ usedAt: null })
    .where(and(eq(invites.id, id), isNull(invites.usedBy)))
    .run();
}

/** Deletes an admin's invitation that hasn't been accepted; `false` when there is none. */
export function withdrawInvite(db: Db, id: string): boolean {
  const gone = db
    .delete(invites)
    .where(and(eq(invites.id, id), isNull(invites.usedAt), isNull(invites.deckId)))
    .returning({ id: invites.id })
    .all();
  return gone.length > 0;
}

const DAY_MS = 24 * 3600_000;

/**
 * Counts one invitation someone is about to have mailed (M51), and returns its id, or `null` when
 * they had `limit` in the last 24 hours. Checked and counted in one go, so requests at the same
 * moment can't share the last one left.
 */
export function countInviteMail(db: Db, userId: string, limit: number, now: Date): string | null {
  return db.transaction((tx) => {
    tx.delete(inviteMails)
      .where(lte(inviteMails.sentAt, new Date(now.getTime() - DAY_MS)))
      .run();
    const sent = tx
      .select({ n: count() })
      .from(inviteMails)
      .where(eq(inviteMails.userId, userId))
      .get();
    if ((sent?.n ?? 0) >= limit) return null;
    const id = crypto.randomUUID();
    tx.insert(inviteMails).values({ id, userId, sentAt: now }).run();
    return id;
  });
}

/** Takes back one counted invitation whose mail couldn't be sent. */
export function uncountInviteMail(db: Db, id: string): void {
  db.delete(inviteMails).where(eq(inviteMails.id, id)).run();
}

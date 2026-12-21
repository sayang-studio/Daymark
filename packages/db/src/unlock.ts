// The one-time unlock (M52): who has it and how, the store orders behind it, and keeping it for
// people who invited editors before it was sold.
import type { Unlocked } from '@daymark/core';
import { and, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';

import type { Db } from './db';
import { deckMembers, invites, purchases, users } from './schema';

export function unlockedOf(db: Db, userId: string): Unlocked | null {
  return db.select({ u: users.unlocked }).from(users).where(eq(users.id, userId)).get()?.u ?? null;
}

/** Gives or takes the unlock; an admin's choice, or a purchase's. */
export function setUnlocked(db: Db, userId: string, how: Unlocked | null): boolean {
  return db.transaction((tx) => {
    const found =
      tx
        .update(users)
        .set({ unlocked: how })
        .where(eq(users.id, userId))
        .returning({ id: users.id })
        .all().length > 0;
    if (found && how === null) dropEditorLinks(tx, userId);
    return found;
  });
}

/**
 * Someone who loses the unlock can't invite editors any more, so their open links that would do
 * so go too; the people already editing stay.
 */
function dropEditorLinks(db: Pick<Db, 'delete'>, userId: string): void {
  db.delete(invites)
    .where(
      and(
        eq(invites.createdBy, userId),
        isNotNull(invites.deckId),
        ne(invites.deckRole, 'viewer'),
        isNull(invites.usedAt),
      ),
    )
    .run();
}

export type PurchaseOutcome =
  /** The account is unlocked by it, now or already. */
  | 'unlocked'
  /** The order unlocked another account. */
  | 'taken'
  /** The order was refunded. */
  | 'refunded';

/**
 * Records a verified store order for an account and unlocks it. The same order again for the same
 * account changes nothing, so the app may send it twice.
 */
export function recordPurchase(
  db: Db,
  input: { userId: string; orderId: string; tokenHash: string; productId: string },
): PurchaseOutcome {
  return db.transaction((tx) => {
    const known = tx
      .select()
      .from(purchases)
      .where(
        sql`${purchases.orderId} = ${input.orderId} or ${purchases.tokenHash} = ${input.tokenHash}`,
      )
      .get();
    if (known) {
      if (known.refundedAt) return 'refunded';
      if (known.userId !== input.userId) return 'taken';
    } else {
      tx.insert(purchases)
        .values({ id: crypto.randomUUID(), store: 'play', ...input })
        .run();
    }
    // A purchase replaces an admin's gift, never what was kept from before (which a refund would
    // then take away).
    tx.update(users)
      .set({ unlocked: 'paid' })
      .where(
        and(
          eq(users.id, input.userId),
          sql`(${users.unlocked} is null or ${users.unlocked} = 'granted')`,
        ),
      )
      .run();
    return 'unlocked';
  });
}

/** Marks an order refunded; a bought unlock with no other order behind it goes. */
export function refundPurchase(db: Db, orderId: string, now: Date): boolean {
  return db.transaction((tx) => {
    const row = tx.select().from(purchases).where(eq(purchases.orderId, orderId)).get();
    if (!row || row.refundedAt) return false;
    tx.update(purchases).set({ refundedAt: now }).where(eq(purchases.id, row.id)).run();
    if (!row.userId) return true;
    const other = tx
      .select({ id: purchases.id })
      .from(purchases)
      .where(and(eq(purchases.userId, row.userId), isNull(purchases.refundedAt)))
      .get();
    if (!other) {
      const locked = tx
        .update(users)
        .set({ unlocked: null })
        .where(and(eq(users.id, row.userId), eq(users.unlocked, 'paid')))
        .returning({ id: users.id })
        .all();
      if (locked.length > 0) dropEditorLinks(tx, row.userId);
    }
    return true;
  });
}

/**
 * When the unlock starts being sold: everyone who already shares a deck they own with an editor
 * or another owner, or has an open link inviting one, keeps inviting for free. Returns how many.
 */
export function keepInviters(db: Db, now: Date): number {
  const sharing = db
    .select({ id: deckMembers.userId })
    .from(deckMembers)
    .where(
      and(
        eq(deckMembers.role, 'owner'),
        sql`exists (select 1 from ${deckMembers} as other where other.deck_id = ${deckMembers.deckId} and other.user_id != ${deckMembers.userId} and other.role in ('owner', 'editor'))`,
      ),
    )
    .all();
  const linking = db
    .select({ id: invites.createdBy })
    .from(invites)
    .where(
      and(
        isNotNull(invites.deckId),
        ne(invites.deckRole, 'viewer'),
        isNull(invites.usedAt),
        sql`${invites.expiresAt} > ${now.getTime()}`,
      ),
    )
    .all();
  const ids = [...new Set([...sharing, ...linking].map((r) => r.id).filter((id) => id !== null))];
  if (ids.length === 0) return 0;
  let kept = 0;
  // A Durable Object's SQLite binds at most 100 values a query.
  for (let i = 0; i < ids.length; i += 90) {
    kept += db
      .update(users)
      .set({ unlocked: 'kept' })
      .where(and(inArray(users.id, ids.slice(i, i + 90)), isNull(users.unlocked)))
      .returning({ id: users.id })
      .all().length;
  }
  return kept;
}

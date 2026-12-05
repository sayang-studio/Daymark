import type { Deck, Webhook } from '@daymark/core';
import { and, eq } from 'drizzle-orm';

import type { Db } from './db';
import { getDeck } from './decks';
import { decks, users, webhooks } from './schema';

type Row = typeof webhooks.$inferSelect;
const toWebhook = (row: Row): Webhook => ({
  url: row.url,
  secret: row.secret,
  createdAt: row.createdAt.toISOString(),
  lastSentAt: row.lastSentAt?.toISOString() ?? null,
  lastStatus: row.lastStatus,
  lastError: row.lastError,
});

const owned = (db: Db, ownerId: string, deckId: string) =>
  db
    .select({ id: decks.id })
    .from(decks)
    .where(and(eq(decks.id, deckId), eq(decks.ownerId, ownerId)))
    .get();

/** A deck's webhook, or `null` when it has none or the deck isn't the owner's. */
export function getWebhook(db: Db, ownerId: string, deckId: string): Webhook | null {
  if (!owned(db, ownerId, deckId)) return null;
  const row = db.select().from(webhooks).where(eq(webhooks.deckId, deckId)).get();
  return row ? toWebhook(row) : null;
}

/**
 * Sets a deck's webhook address. A new webhook gets `secret` and starts looking at moments from
 * `now`, so moments that arrived before it was set aren't sent; changing the address keeps both.
 * `null` when the deck isn't the owner's.
 */
export function setWebhook(
  db: Db,
  ownerId: string,
  deckId: string,
  url: string,
  secret: string,
  now: Date,
): Webhook | null {
  if (!owned(db, ownerId, deckId)) return null;
  const row = db
    .insert(webhooks)
    .values({ deckId, url, secret, createdAt: now, checkedAt: now })
    .onConflictDoUpdate({ target: webhooks.deckId, set: { url } })
    .returning()
    .get();
  return toWebhook(row);
}

/** A new secret for a deck's webhook; `null` when it has none or the deck isn't the owner's. */
export function rotateWebhookSecret(
  db: Db,
  ownerId: string,
  deckId: string,
  secret: string,
): Webhook | null {
  if (!owned(db, ownerId, deckId)) return null;
  const row = db
    .update(webhooks)
    .set({ secret })
    .where(eq(webhooks.deckId, deckId))
    .returning()
    .get();
  return row ? toWebhook(row) : null;
}

export function deleteWebhook(db: Db, ownerId: string, deckId: string): boolean {
  if (!owned(db, ownerId, deckId)) return false;
  const gone = db
    .delete(webhooks)
    .where(eq(webhooks.deckId, deckId))
    .returning({ id: webhooks.deckId })
    .all();
  return gone.length > 0;
}

/** A webhook with its deck, for the sender. Not scoped to an owner: it runs for every deck. */
export type DueWebhook = {
  deck: Deck;
  ownerId: string;
  ownerRole: 'admin' | 'user';
  url: string;
  secret: string;
  checkedAt: Date;
};

/** Every webhook of a deck whose owner isn't disabled, with the deck as it is now. */
export function listWebhooks(db: Db): DueWebhook[] {
  const rows = db
    .select({ hook: webhooks, ownerId: decks.ownerId, role: users.role, banned: users.banned })
    .from(webhooks)
    .innerJoin(decks, eq(decks.id, webhooks.deckId))
    .innerJoin(users, eq(users.id, decks.ownerId))
    .all();
  return rows.flatMap(({ hook, ownerId, role, banned }) => {
    if (banned) return [];
    const deck = getDeck(db, ownerId, hook.deckId);
    if (!deck) return [];
    const ownerRole = role === 'admin' ? ('admin' as const) : ('user' as const);
    return [
      { deck, ownerId, ownerRole, url: hook.url, secret: hook.secret, checkedAt: hook.checkedAt },
    ];
  });
}

/** Moves a webhook's mark on: moments up to `at` have been looked at. */
export function markWebhookChecked(db: Db, deckId: string, at: Date): void {
  db.update(webhooks).set({ checkedAt: at }).where(eq(webhooks.deckId, deckId)).run();
}

/** Notes how a call went, for the owner to see. */
export function recordWebhookCall(
  db: Db,
  deckId: string,
  call: { at: Date; status: number | null; error: string | null },
): void {
  db.update(webhooks)
    .set({ lastSentAt: call.at, lastStatus: call.status, lastError: call.error })
    .where(eq(webhooks.deckId, deckId))
    .run();
}

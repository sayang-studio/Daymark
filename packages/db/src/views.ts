import { and, eq, gte, inArray, lte, sql, sum } from 'drizzle-orm';

import type { Db } from './db';
import { deckViews, decks } from './schema';

/** Counts one visit to a deck on a UTC day (`YYYY-MM-DD`). Only totals are kept. */
export function recordView(db: Db, deckId: string, day: string): void {
  db.insert(deckViews)
    .values({ deckId, day, views: 1 })
    .onConflictDoUpdate({
      target: [deckViews.deckId, deckViews.day],
      set: { views: sql`${deckViews.views} + 1` },
    })
    .run();
}

/** Visits to each of an owner's decks between two days, both included; decks with none are left out. */
export function viewTotals(
  db: Db,
  ownerId: string,
  from: string,
  to: string,
): Record<string, number> {
  const rows = db
    .select({ deckId: deckViews.deckId, views: sum(deckViews.views).mapWith(Number) })
    .from(deckViews)
    .innerJoin(decks, eq(decks.id, deckViews.deckId))
    .where(and(eq(decks.ownerId, ownerId), gte(deckViews.day, from), lte(deckViews.day, to)))
    .groupBy(deckViews.deckId)
    .all();
  return Object.fromEntries(rows.map((r) => [r.deckId, r.views]));
}

/**
 * Visits per day to one of an owner's decks, for the given days in their order (0 for a day
 * nobody came); `null` when the deck isn't theirs.
 */
export function deckViewDays(
  db: Db,
  ownerId: string,
  deckId: string,
  days: readonly string[],
): { day: string; views: number }[] | null {
  const owned = db
    .select({ id: decks.id })
    .from(decks)
    .where(and(eq(decks.id, deckId), eq(decks.ownerId, ownerId)))
    .get();
  if (!owned) return null;
  const rows =
    days.length === 0
      ? []
      : db
          .select({ day: deckViews.day, views: deckViews.views })
          .from(deckViews)
          .where(and(eq(deckViews.deckId, deckId), inArray(deckViews.day, [...days])))
          .all();
  const byDay = new Map(rows.map((r) => [r.day, r.views]));
  return days.map((day) => ({ day, views: byDay.get(day) ?? 0 }));
}

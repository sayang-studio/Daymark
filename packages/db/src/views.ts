// Queries for deck view counts.
import { and, eq, gte, inArray, lte, sql, sum } from 'drizzle-orm';

import type { Db } from './db';
import { memberDeckIds, reachDeck } from './members';
import { deckViews } from './schema';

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

/**
 * Visits between two days, both included, to each deck someone edits or owns (viewers don't see
 * counts, M23); decks with none are left out.
 */
export function viewTotals(
  db: Db,
  userId: string,
  from: string,
  to: string,
): Record<string, number> {
  const ids = memberDeckIds(db, userId, 'editor');
  if (ids.length === 0) return {};
  const rows = db
    .select({ deckId: deckViews.deckId, views: sum(deckViews.views).mapWith(Number) })
    .from(deckViews)
    .where(and(inArray(deckViews.deckId, ids), gte(deckViews.day, from), lte(deckViews.day, to)))
    .groupBy(deckViews.deckId)
    .all();
  return Object.fromEntries(rows.map((r) => [r.deckId, r.views]));
}

/**
 * Visits per day to a deck someone edits or owns, for the given days in their order (0 for a day
 * nobody came); `null` for anyone else.
 */
export function deckViewDays(
  db: Db,
  userId: string,
  deckId: string,
  days: readonly string[],
): { day: string; views: number }[] | null {
  if (!reachDeck(db, userId, deckId, 'editor')) return null;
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

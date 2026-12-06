// Moderation (M38): reports, the admins' queue, decks an admin holds, the daily summary's
// bookkeeping and the counts quotas need. Reports are for admins: nothing here is shown to a
// deck's owners but what was hidden.
import type { HeldDeck, Moderation, ReportGroup, ReportKind, ReportReason } from '@daymark/core';
import { and, asc, count, desc, eq, gt, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';

import type { Db } from './client';
import { decks, guestPosts, reports, users } from './schema';

const isUniqueViolation = (error: unknown) =>
  error instanceof Error && /UNIQUE constraint failed/i.test(error.message);

/**
 * Files a report; `duplicate` when this person reported this item before, whatever became of
 * that report (one per person per item, docs/brief.md).
 */
export function addReport(
  db: Db,
  input: {
    kind: ReportKind;
    targetId: string;
    deckId: string;
    reporterId: string;
    reason: ReportReason;
    note?: string | undefined;
    at: Date;
  },
): 'added' | 'duplicate' {
  try {
    db.insert(reports)
      .values({
        id: crypto.randomUUID(),
        kind: input.kind,
        targetId: input.targetId,
        deckId: input.deckId,
        reporterId: input.reporterId,
        reason: input.reason,
        note: input.note || null,
        createdAt: input.at,
      })
      .run();
    return 'added';
  } catch (error) {
    if (isUniqueViolation(error)) return 'duplicate';
    throw error;
  }
}

/** Whether someone already reported an item. */
export function hasReported(db: Db, kind: ReportKind, targetId: string, userId: string): boolean {
  return !!db
    .select({ id: reports.id })
    .from(reports)
    .where(
      and(eq(reports.kind, kind), eq(reports.targetId, targetId), eq(reports.reporterId, userId)),
    )
    .get();
}

/**
 * Every item with open reports, the most reported first, then the latest. `searchAllowed` is the
 * instance's “Decks in search results” setting, to tell whether a deck is in them now.
 */
export function reportQueue(db: Db, searchAllowed: boolean): ReportGroup[] {
  const reporter = alias(users, 'reporter');
  const rows = db
    .select({
      kind: reports.kind,
      targetId: reports.targetId,
      reason: reports.reason,
      note: reports.note,
      createdAt: reports.createdAt,
      reporter: reporter.name,
      deck: decks,
      maker: users,
    })
    .from(reports)
    .innerJoin(decks, eq(decks.id, reports.deckId))
    .innerJoin(users, eq(users.id, decks.ownerId))
    .innerJoin(reporter, eq(reporter.id, reports.reporterId))
    .where(eq(reports.status, 'open'))
    .orderBy(desc(reports.createdAt))
    .all();
  const groups = new Map<string, ReportGroup>();
  for (const row of rows) {
    const key = `${row.kind}:${row.targetId}`;
    let group = groups.get(key);
    if (!group) {
      const maker = row.maker;
      const d = row.deck;
      group = {
        kind: row.kind,
        targetId: row.targetId,
        deck: {
          id: d.id,
          name: d.name,
          ref: d.slug ?? d.id,
          access: d.access,
          enabled: d.enabled,
          inSearch:
            searchAllowed &&
            d.discoverable &&
            d.enabled &&
            d.access === 'link' &&
            d.archivedAt === null &&
            d.moderation === null &&
            !maker.banned,
          maker: {
            id: d.ownerId,
            name: maker.name,
            email: maker.email,
            disabled: !!maker.banned,
            role: maker.role,
          },
        },
        reasons: {},
        count: 0,
        notes: [],
        firstAt: row.createdAt.toISOString(),
        lastAt: row.createdAt.toISOString(),
      };
      groups.set(key, group);
    }
    group.count++;
    group.reasons[row.reason] = (group.reasons[row.reason] ?? 0) + 1;
    // Rows come newest first.
    group.firstAt = row.createdAt.toISOString();
    if (row.note) {
      group.notes.push({
        reason: row.reason,
        note: row.note,
        by: row.reporter,
        at: row.createdAt.toISOString(),
      });
    }
  }
  // A greeting's words and writer (M32), for the admin to judge.
  for (const group of groups.values()) {
    if (group.kind !== 'greeting') continue;
    const post = db
      .select({ text: guestPosts.text, status: guestPosts.status, author: users })
      .from(guestPosts)
      .innerJoin(users, eq(users.id, guestPosts.userId))
      .where(eq(guestPosts.id, group.targetId))
      .get();
    group.greeting = post
      ? {
          text: post.text,
          status: post.status,
          author: {
            id: post.author.id,
            name: post.author.name,
            disabled: !!post.author.banned,
            role: post.author.role,
          },
        }
      : null;
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || b.lastAt.localeCompare(a.lastAt));
}

/** The reasons of an item's open reports, most given first. */
export function openReasons(db: Db, kind: ReportKind, targetId: string): ReportReason[] {
  const rows = db
    .select({ reason: reports.reason, n: count() })
    .from(reports)
    .where(and(eq(reports.kind, kind), eq(reports.targetId, targetId), eq(reports.status, 'open')))
    .groupBy(reports.reason)
    .all();
  return rows.sort((a, b) => b.n - a.n).map((r) => r.reason);
}

/** Closes every open report of an item; how many were open. */
export function resolveReports(
  db: Db,
  kind: ReportKind,
  targetId: string,
  status: 'dismissed' | 'actioned',
  by: string,
  at: Date,
): number {
  return db
    .update(reports)
    .set({ status, resolvedAt: at, resolvedBy: by })
    .where(and(eq(reports.kind, kind), eq(reports.targetId, targetId), eq(reports.status, 'open')))
    .returning({ id: reports.id })
    .all().length;
}

/**
 * Holds a deck after reports: out of search results, or disabled for visitors. A disabled deck
 * stays disabled if an admin later only unlists it; reasons add up. `false` when there's no deck.
 */
export function holdDeck(
  db: Db,
  deckId: string,
  action: Moderation['action'],
  reasons: ReportReason[],
  at: Date,
): boolean {
  return db.transaction((tx) => {
    const row = tx
      .select({ moderation: decks.moderation, enabled: decks.enabled })
      .from(decks)
      .where(eq(decks.id, deckId))
      .get();
    if (!row) return false;
    const was = row.moderation;
    const disabling = was?.action !== 'disabled' && action === 'disabled';
    const next: Moderation = {
      action: was?.action === 'disabled' ? 'disabled' : action,
      at: at.toISOString(),
      reasons: [...new Set([...(was?.reasons ?? []), ...reasons])],
      // An owner who had switched the deck off keeps it off once the hold is lifted.
      ...(disabling
        ? { wasEnabled: row.enabled }
        : was?.wasEnabled !== undefined
          ? { wasEnabled: was.wasEnabled }
          : {}),
    };
    tx.update(decks)
      .set({
        moderation: next,
        discoverable: false,
        ...(next.action === 'disabled' ? { enabled: false } : {}),
        updatedAt: at,
      })
      .where(eq(decks.id, deckId))
      .run();
    return true;
  });
}

/**
 * Lets a held deck go: a disabled one is enabled again as it was before the hold; one taken out
 * of search results stays out until its owners choose again. `null` when it wasn't held.
 */
export function releaseDeck(db: Db, deckId: string, at: Date): Moderation | null {
  return db.transaction((tx) => {
    const row = tx
      .select({ moderation: decks.moderation })
      .from(decks)
      .where(eq(decks.id, deckId))
      .get();
    const was = row?.moderation ?? null;
    if (!was) return null;
    tx.update(decks)
      .set({
        moderation: null,
        ...(was.action === 'disabled' ? { enabled: was.wasEnabled ?? true } : {}),
        updatedAt: at,
      })
      .where(eq(decks.id, deckId))
      .run();
    return was;
  });
}

/** Every deck an admin holds, the latest first. */
export function heldDecks(db: Db): HeldDeck[] {
  return db
    .select()
    .from(decks)
    .where(isNotNull(decks.moderation))
    .all()
    .flatMap((d) =>
      d.moderation
        ? [
            {
              id: d.id,
              name: d.name,
              ref: d.slug ?? d.id,
              action: d.moderation.action,
              at: d.moderation.at,
              reasons: d.moderation.reasons,
            },
          ]
        : [],
    )
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** How many decks someone made (`decks.owner_id`), for the deck quota. */
export function decksMadeBy(db: Db, userId: string): number {
  return db.select({ n: count() }).from(decks).where(eq(decks.ownerId, userId)).get()?.n ?? 0;
}

/** Whether an admin gets the daily mail of new reports. */
export function reportSummaryOn(db: Db, userId: string): boolean {
  const row = db
    .select({ at: users.reportSummaryAt })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  return !!row?.at;
}

/** Switches someone's daily summary on (from `at`: older reports aren't mailed) or off. */
export function setReportSummary(db: Db, userId: string, on: boolean, at: Date): void {
  db.update(users)
    .set({ reportSummaryAt: on ? at : null })
    .where(and(eq(users.id, userId), on ? isNull(users.reportSummaryAt) : undefined))
    .run();
}

/** Admins who get the daily summary, and how far theirs has gone. Disabled admins get none. */
export function summaryReaders(db: Db): { id: string; email: string; name: string; since: Date }[] {
  return db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      since: users.reportSummaryAt,
    })
    .from(users)
    .where(
      and(
        eq(users.role, 'admin'),
        isNotNull(users.reportSummaryAt),
        or(isNull(users.banned), eq(users.banned, false)),
      ),
    )
    .orderBy(asc(users.createdAt))
    .all()
    .flatMap((r) => (r.since ? [{ ...r, since: r.since }] : []));
}

/** Moves an admin's summary on to `at` once it is sent. */
export function markSummarySent(db: Db, userId: string, at: Date): void {
  db.update(users).set({ reportSummaryAt: at }).where(eq(users.id, userId)).run();
}

/**
 * Reports filed after `from` and up to `to` that are still open, for the summary: per deck, its
 * name and how many people gave each reason. Never a moment's words or a reporter's note.
 */
export function newReports(
  db: Db,
  from: Date,
  to: Date,
): { deckId: string; name: string; reasons: Partial<Record<ReportReason, number>> }[] {
  const rows = db
    .select({ deckId: reports.deckId, name: decks.name, reason: reports.reason })
    .from(reports)
    .innerJoin(decks, eq(decks.id, reports.deckId))
    .where(and(eq(reports.status, 'open'), gt(reports.createdAt, from), lte(reports.createdAt, to)))
    .all();
  const byDeck = new Map<
    string,
    { deckId: string; name: string; reasons: Partial<Record<ReportReason, number>> }
  >();
  for (const row of rows) {
    const entry = byDeck.get(row.deckId) ?? { deckId: row.deckId, name: row.name, reasons: {} };
    entry.reasons[row.reason] = (entry.reasons[row.reason] ?? 0) + 1;
    byDeck.set(row.deckId, entry);
  }
  return [...byDeck.values()];
}

/** How many reports are open, for the settings' count. */
export function openReportCount(db: Db): number {
  return db.select({ n: count() }).from(reports).where(eq(reports.status, 'open')).get()?.n ?? 0;
}

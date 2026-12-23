// Queries for reminders: members' own, visitors' subscriptions and push devices.
import {
  DEFAULT_REMINDER_TIME,
  REMINDER_CATCH_UP_MS,
  type DeckReminders,
  type PushSubscriptionInput,
  type ReminderOffset,
} from '@daymark/core';
import { and, count, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';

import type { Db } from './db';
import { reachDeck } from './members';
import { decks, events, pushDevices, reminders, users, type ReminderRetry } from './schema';

// Reminders (M24). Members choose their own reminders for decks they belong to; visitors of a
// deck shared by link subscribe with the bell, by mail or this device's notifications. What is
// kept for a visitor is only where to send, and it goes on unsubscribe, after the last reminder,
// or when the deck stops being shared (docs/brief.md).

export type ReminderRow = typeof reminders.$inferSelect;
export type { ReminderRetry } from './schema';

const newId = () => crypto.randomUUID();
/** At most this many visitors' subscriptions per deck, so the bell can't fill the database. */
export const MAX_VISITORS_PER_DECK = 2000;

/** A member's reminders on a deck, or `null` when they aren't one of its members. */
export function memberReminders(
  db: Db,
  userId: string,
  deckId: string,
): { deck: DeckReminders | null; moments: Record<string, ReminderOffset[]> } | null {
  if (!reachDeck(db, userId, deckId, 'viewer')) return null;
  const rows = db
    .select()
    .from(reminders)
    .where(and(eq(reminders.deckId, deckId), eq(reminders.userId, userId)))
    .all();
  const deckRow = rows.find((r) => r.eventId === null);
  return {
    deck: deckRow
      ? {
          offsets: deckRow.offsets,
          time: deckRow.atTime,
          mail: deckRow.byMail,
          push: deckRow.byPush,
        }
      : null,
    moments: Object.fromEntries(
      rows.flatMap((r) => (r.eventId === null ? [] : [[r.eventId, r.offsets] as const])),
    ),
  };
}

const memberRow = (userId: string, deckId: string, eventId: string | null) =>
  and(
    eq(reminders.deckId, deckId),
    eq(reminders.userId, userId),
    eventId === null ? isNull(reminders.eventId) : eq(reminders.eventId, eventId),
  );

// A changed choice keeps its row's mark (at most ten minutes back), so a reminder due but not yet
// sent when someone saves still goes out, and nothing older is sent again. One that failed and waits for
// its second try is kept too.
const REMARK_MS = 10 * 60 * 1000;
function keptMark(db: Db, where: ReturnType<typeof memberRow>, now: Date) {
  const old = db
    .select({ at: reminders.checkedAt, retry: reminders.retry })
    .from(reminders)
    .where(where)
    .get();
  if (!old) return { checkedAt: now, retry: null };
  const at = Math.min(now.getTime(), Math.max(old.at.getTime(), now.getTime() - REMARK_MS));
  return { checkedAt: new Date(at), retry: old.retry };
}

/**
 * Sets a member's reminders for every moment of a deck; no reminders chosen removes them. A new
 * choice starts from `now`, so nothing already past is sent. `false` when they aren't a member.
 */
export function setDeckReminders(
  db: Db,
  userId: string,
  deckId: string,
  prefs: DeckReminders,
  now: Date,
): boolean {
  if (!reachDeck(db, userId, deckId, 'viewer')) return false;
  const mark = keptMark(db, memberRow(userId, deckId, null), now);
  db.transaction((tx) => {
    tx.delete(reminders)
      .where(memberRow(userId, deckId, null))
      .run();
    if (prefs.offsets.length === 0) return;
    tx.insert(reminders)
      .values({
        id: newId(),
        deckId,
        eventId: null,
        userId,
        offsets: prefs.offsets,
        atTime: prefs.time,
        byMail: prefs.mail,
        byPush: prefs.push,
        confirmed: true,
        ...mark,
      })
      .run();
  });
  return true;
}

/**
 * A member's own choice for one moment: `null` follows the deck, `[]` never reminds. `false`
 * when they aren't a member or the moment isn't the deck's.
 */
export function setMomentReminders(
  db: Db,
  userId: string,
  deckId: string,
  eventId: string,
  offsets: ReminderOffset[] | null,
  now: Date,
): boolean {
  if (!reachDeck(db, userId, deckId, 'viewer')) return false;
  const event = db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.id, eventId), eq(events.deckId, deckId)))
    .get();
  if (!event) return false;
  const mark = keptMark(db, memberRow(userId, deckId, eventId), now);
  db.transaction((tx) => {
    tx.delete(reminders)
      .where(memberRow(userId, deckId, eventId))
      .run();
    if (offsets === null) return;
    // The time and the ways to send come from the member's deck row when they send.
    tx.insert(reminders)
      .values({
        id: newId(),
        deckId,
        eventId,
        userId,
        offsets,
        atTime: DEFAULT_REMINDER_TIME,
        byMail: false,
        byPush: false,
        confirmed: true,
        ...mark,
      })
      .run();
  });
  return true;
}

/** Keeps a member's browser for notifications; the same browser again replaces its keys. */
export function addPushDevice(db: Db, userId: string, sub: PushSubscriptionInput): void {
  db.insert(pushDevices)
    .values({
      id: newId(),
      userId,
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
    })
    .onConflictDoUpdate({
      target: pushDevices.endpoint,
      set: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
      // A browser already kept for someone else stays theirs.
      setWhere: eq(pushDevices.userId, userId),
    })
    .run();
}

/** Stops notifications to one of a member's browsers. */
export function removePushDevice(db: Db, userId: string, endpoint: string): boolean {
  const gone = db
    .delete(pushDevices)
    .where(and(eq(pushDevices.userId, userId), eq(pushDevices.endpoint, endpoint)))
    .returning({ id: pushDevices.id })
    .all();
  return gone.length > 0;
}

export type PushTarget = { endpoint: string; p256dh: string; auth: string };

export function pushDevicesOf(db: Db, userId: string): PushTarget[] {
  return db
    .select({ endpoint: pushDevices.endpoint, p256dh: pushDevices.p256dh, auth: pushDevices.auth })
    .from(pushDevices)
    .where(eq(pushDevices.userId, userId))
    .all();
}

/** How many visitors' subscriptions a deck has (confirmed or waiting). */
export function countVisitorReminders(db: Db, deckId: string): number {
  return (
    db
      .select({ n: count() })
      .from(reminders)
      .where(and(eq(reminders.deckId, deckId), isNull(reminders.userId)))
      .get()?.n ?? 0
  );
}

/** Whether this address already gets reminders of this deck, confirmed. */
export function confirmedVisitor(db: Db, deckId: string, email: string): boolean {
  return !!db
    .select({ id: reminders.id })
    .from(reminders)
    .where(
      and(
        eq(reminders.deckId, deckId),
        isNull(reminders.userId),
        eq(reminders.email, email),
        eq(reminders.confirmed, true),
      ),
    )
    .get();
}

export type VisitorTarget = { email: string } | { endpoint: string; p256dh: string; auth: string };

/**
 * A visitor's subscription. The same browser or address on the same deck replaces its older one,
 * so a moment is never reminded twice. `null` when the deck already has as many as it may.
 */
export function addVisitorReminder(
  db: Db,
  input: {
    deckId: string;
    eventId: string | null;
    offsets: ReminderOffset[];
    atTime: string;
    target: VisitorTarget;
    confirmed: boolean;
    now: Date;
  },
): ReminderRow | null {
  return db.transaction((tx) => {
    const { target } = input;
    const same = and(
      eq(reminders.deckId, input.deckId),
      isNull(reminders.userId),
      'email' in target
        ? eq(reminders.email, target.email)
        : eq(reminders.endpoint, target.endpoint),
    );
    tx.delete(reminders).where(same).run();
    const taken =
      tx
        .select({ n: count() })
        .from(reminders)
        .where(and(eq(reminders.deckId, input.deckId), isNull(reminders.userId)))
        .get()?.n ?? 0;
    if (taken >= MAX_VISITORS_PER_DECK) return null;
    return tx
      .insert(reminders)
      .values({
        id: newId(),
        deckId: input.deckId,
        eventId: input.eventId,
        userId: null,
        offsets: input.offsets,
        atTime: input.atTime,
        byMail: 'email' in target,
        byPush: !('email' in target),
        email: 'email' in target ? target.email : null,
        endpoint: 'email' in target ? null : target.endpoint,
        p256dh: 'email' in target ? null : target.p256dh,
        auth: 'email' in target ? null : target.auth,
        confirmed: input.confirmed,
        createdAt: input.now,
        checkedAt: input.now,
      })
      .returning()
      .get();
  });
}

/** A subscription with its deck's name, for the stop and confirm page. */
export function getReminder(
  db: Db,
  id: string,
): { row: ReminderRow; deckName: string; deckRef: string } | null {
  const found = db
    .select({ row: reminders, name: decks.name, slug: decks.slug })
    .from(reminders)
    .innerJoin(decks, eq(decks.id, reminders.deckId))
    .where(eq(reminders.id, id))
    .get();
  return found
    ? { row: found.row, deckName: found.name, deckRef: found.slug ?? found.row.deckId }
    : null;
}

/** A visitor opened the link in the confirmation mail: reminders start from `now`. */
export function confirmReminder(db: Db, id: string, now: Date): void {
  db.update(reminders).set({ confirmed: true, checkedAt: now }).where(eq(reminders.id, id)).run();
}

/**
 * Stops a reminder from its link: a visitor's subscription is deleted; a member's link stops all
 * their reminders for that deck.
 */
export function stopReminder(db: Db, id: string): void {
  const row = db.select().from(reminders).where(eq(reminders.id, id)).get();
  if (!row) return;
  if (row.userId === null) db.delete(reminders).where(eq(reminders.id, id)).run();
  else {
    db.delete(reminders)
      .where(and(eq(reminders.deckId, row.deckId), eq(reminders.userId, row.userId)))
      .run();
  }
}

export function deleteReminder(db: Db, id: string): void {
  db.delete(reminders).where(eq(reminders.id, id)).run();
}

/** A push service said a browser's subscription is gone: forget it everywhere. */
export function forgetEndpoint(db: Db, endpoint: string): void {
  db.delete(reminders).where(eq(reminders.endpoint, endpoint)).run();
  db.delete(pushDevices).where(eq(pushDevices.endpoint, endpoint)).run();
}

/** Deletes every visitor's subscription to a deck, as when it stops being shared by link. */
export function forgetVisitors(db: Db, deckId: string): void {
  db.delete(reminders)
    .where(and(eq(reminders.deckId, deckId), isNull(reminders.userId)))
    .run();
}

/**
 * The tidying before each pass: visitors' mail never confirmed within two days, then
 * `forgetLostSubscribers`.
 */
export function cleanUpReminders(db: Db, now: Date): void {
  const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);
  db.delete(reminders)
    .where(
      and(
        isNull(reminders.userId),
        eq(reminders.confirmed, false),
        lt(reminders.createdAt, twoDaysAgo),
      ),
    )
    .run();
  // What waits for a second try holds a device's address: no longer than it could still be sent,
  // also where nothing looks at it again (an archived deck).
  const stale = now.getTime() - REMINDER_CATCH_UP_MS;
  db.update(reminders)
    .set({ retry: null })
    .where(
      and(isNotNull(reminders.retry), sql`json_extract(${reminders.retry}, '$.at') < ${stale}`),
    )
    .run();
  forgetLostSubscribers(db);
}

/**
 * Visitors of decks no longer enabled and shared by link, archived (M26) or whose maker is
 * disabled, and members' rows for decks they have left. Also run straight after an admin or a
 * member changes one of those (M46), so an address isn't kept until the next pass.
 */
export function forgetLostSubscribers(db: Db): void {
  db.delete(reminders)
    .where(
      and(
        isNull(reminders.userId),
        sql`${reminders.deckId} not in (
          select ${decks.id} from ${decks} join ${users} on ${users.id} = ${decks.ownerId}
          where ${decks.enabled} = 1 and ${decks.access} = 'link' and ${decks.archivedAt} is null
            and coalesce(${users.banned}, 0) = 0)`,
      ),
    )
    .run();
  db.delete(reminders)
    .where(
      and(
        isNotNull(reminders.userId),
        sql`not exists (select 1 from deck_members m where m.deck_id = ${reminders.deckId} and m.user_id = ${reminders.userId})`,
      ),
    )
    .run();
}

/** Every subscription that may send, for the sender. Not scoped to a person: it runs for all. */
export function activeReminders(db: Db): ReminderRow[] {
  return db
    .select()
    .from(reminders)
    .where(or(eq(reminders.confirmed, true), isNotNull(reminders.userId)))
    .all();
}

/** Moves a subscription's mark on: reminders up to `at` have been sent. */
export function markReminderChecked(db: Db, id: string, at: Date): void {
  db.update(reminders).set({ checkedAt: at }).where(eq(reminders.id, id)).run();
}

/** Keeps what couldn't be sent for one more try, or forgets it (`null`). */
export function setReminderRetry(db: Db, id: string, retry: ReminderRetry | null): void {
  db.update(reminders).set({ retry }).where(eq(reminders.id, id)).run();
}

/** A member's address and whether they are disabled, for sending them mail. */
export function memberContact(db: Db, userId: string): { email: string; disabled: boolean } | null {
  const row = db
    .select({ email: users.email, banned: users.banned })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  return row ? { email: row.email, disabled: !!row.banned } : null;
}

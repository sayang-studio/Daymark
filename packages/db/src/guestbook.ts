// The guest book (M32): greetings and reactions on a deck's moments, and the queue owners and
// editors approve them in. Who may read or write is the server's to check (deck access, the
// switches, covered moments); these queries keep every post and reaction to its deck. The queue
// takes any kind of guest post, so photographs from guests (M33) join it as another kind.
import {
  noReactions,
  type DeckGuestBook,
  type GuestPhoto,
  type GuestPost,
  type GuestPostKind,
  type GuestPostStatus,
  type PublicGreeting,
  type PublicMomentBook,
  type Reaction,
} from '@daymark/core';
import { and, asc, count, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';

import type { Db } from './client';
import { deckImages, guestPosts, images, reactions, users } from './schema';

type PostRow = typeof guestPosts.$inferSelect;

const toPost = (row: PostRow, name: string): GuestPost => ({
  id: row.id,
  kind: row.kind,
  eventId: row.eventId,
  text: row.text,
  photo: row.photo ?? null,
  status: row.status,
  author: { id: row.userId, name },
  createdAt: row.createdAt.toISOString(),
  decidedAt: row.decidedAt?.toISOString() ?? null,
});

/** Adds a guest's post to a moment, waiting or approved as the deck says. */
export function addGuestPost(
  db: Db,
  input: {
    kind: GuestPostKind;
    deckId: string;
    eventId: string;
    userId: string;
    text: string;
    /** A photograph's upload (M33). */
    photo?: GuestPhoto;
    status: 'pending' | 'approved';
    at: Date;
  },
): GuestPost {
  const row = db
    .insert(guestPosts)
    .values({
      id: crypto.randomUUID(),
      kind: input.kind,
      deckId: input.deckId,
      eventId: input.eventId,
      userId: input.userId,
      text: input.text,
      photo: input.photo ?? null,
      status: input.status,
      createdAt: input.at,
      ...(input.status === 'approved' ? { decidedAt: input.at } : {}),
    })
    .returning()
    .get();
  const name = db.select({ name: users.name }).from(users).where(eq(users.id, input.userId)).get();
  return toPost(row, name?.name ?? '');
}

/** How many of someone's greetings on a deck still wait, and how many a moment holds in all. */
export function guestPostCounts(
  db: Db,
  deckId: string,
  eventId: string,
  userId: string,
): { pendingMine: number; onMoment: number } {
  const pendingMine =
    db
      .select({ n: count() })
      .from(guestPosts)
      .where(
        and(
          eq(guestPosts.deckId, deckId),
          eq(guestPosts.userId, userId),
          eq(guestPosts.kind, 'greeting'),
          eq(guestPosts.status, 'pending'),
        ),
      )
      .get()?.n ?? 0;
  const onMoment =
    db
      .select({ n: count() })
      .from(guestPosts)
      .where(and(eq(guestPosts.eventId, eventId), eq(guestPosts.kind, 'greeting')))
      .get()?.n ?? 0;
  return { pendingMine, onMoment };
}

/** A post with its deck, for checks before acting on it; null when there is none. */
export function guestPostById(db: Db, id: string): (GuestPost & { deckId: string }) | null {
  const row = db
    .select({ post: guestPosts, name: users.name })
    .from(guestPosts)
    .innerJoin(users, eq(users.id, guestPosts.userId))
    .where(eq(guestPosts.id, id))
    .get();
  return row ? { ...toPost(row.post, row.name), deckId: row.post.deckId } : null;
}

/** A disabled account's greetings and reactions (M38) leave with it, as its decks do. */
const enabled = or(isNull(users.banned), eq(users.banned, false));

/** The editor's queue: every post on the deck, newest first, and each moment's reactions. */
export function deckGuestBook(db: Db, deckId: string): DeckGuestBook {
  const posts = db
    .select({ post: guestPosts, name: users.name })
    .from(guestPosts)
    .innerJoin(users, eq(users.id, guestPosts.userId))
    .where(eq(guestPosts.deckId, deckId))
    .orderBy(asc(guestPosts.createdAt))
    .all()
    .reverse()
    .map((r) => toPost(r.post, r.name));
  const counted: DeckGuestBook['reactions'] = {};
  for (const r of db
    .select({ eventId: reactions.eventId, reaction: reactions.reaction, n: count() })
    .from(reactions)
    .innerJoin(users, eq(users.id, reactions.userId))
    .where(and(eq(reactions.deckId, deckId), enabled))
    .groupBy(reactions.eventId, reactions.reaction)
    .all()) {
    (counted[r.eventId] ??= noReactions())[r.reaction] = r.n;
  }
  return { posts, reactions: counted };
}

/** An owner's or editor's decision; false when the post isn't on this deck. */
export function decideGuestPost(
  db: Db,
  deckId: string,
  id: string,
  status: Exclude<GuestPostStatus, 'pending'>,
  by: string,
  at: Date,
): GuestPost | null {
  const row = db
    .update(guestPosts)
    .set({ status, decidedAt: at, decidedBy: by })
    .where(and(eq(guestPosts.id, id), eq(guestPosts.deckId, deckId)))
    .returning()
    .get();
  if (!row) return null;
  const name = db.select({ name: users.name }).from(users).where(eq(users.id, row.userId)).get();
  return toPost(row, name?.name ?? '');
}

/**
 * Deletes a post: by the deck's editors (`deckId` given), or by its own writer (`userId` given),
 * whatever its status. False when there is no such post for them.
 */
export function deleteGuestPost(
  db: Db,
  id: string,
  by: { deckId: string } | { userId: string },
): boolean {
  const owned =
    'deckId' in by ? eq(guestPosts.deckId, by.deckId) : eq(guestPosts.userId, by.userId);
  return (
    db
      .delete(guestPosts)
      .where(and(eq(guestPosts.id, id), owned))
      .returning({ id: guestPosts.id })
      .all().length > 0
  );
}

/** Hides a post after reports (M38), whoever decided before. */
export function hideGuestPost(db: Db, id: string, by: string, at: Date): boolean {
  return (
    db
      .update(guestPosts)
      .set({ status: 'hidden', decidedAt: at, decidedBy: by })
      .where(eq(guestPosts.id, id))
      .returning({ id: guestPosts.id })
      .all().length > 0
  );
}

/** Sets someone's reaction to a moment, replacing the one they had. */
export function setReaction(
  db: Db,
  input: { deckId: string; eventId: string; userId: string; reaction: Reaction; at: Date },
): void {
  db.insert(reactions)
    .values({
      deckId: input.deckId,
      eventId: input.eventId,
      userId: input.userId,
      reaction: input.reaction,
      createdAt: input.at,
    })
    .onConflictDoUpdate({
      target: [reactions.eventId, reactions.userId],
      set: { reaction: input.reaction, createdAt: input.at },
    })
    .run();
}

/** Takes someone's reaction to a moment back. */
export function clearReaction(db: Db, eventId: string, userId: string): void {
  db.delete(reactions)
    .where(and(eq(reactions.eventId, eventId), eq(reactions.userId, userId)))
    .run();
}

/**
 * The guest book of the given moments as the deck page shows it to `viewer` (null: nobody signed
 * in): reaction counts, the viewer's own reaction, approved greetings, and the viewer's own
 * greetings whatever their status. Moments not named (covered, hidden) are left out entirely.
 */
export function publicGuestBook(
  db: Db,
  deckId: string,
  eventIds: readonly string[],
  viewer: string | null,
): Record<string, PublicMomentBook> {
  const books: Record<string, PublicMomentBook> = {};
  for (const id of eventIds) books[id] = { reactions: noReactions(), mine: null, greetings: [] };
  if (eventIds.length === 0) return books;
  const ids = [...eventIds];
  for (const r of db
    .select({ eventId: reactions.eventId, reaction: reactions.reaction, n: count() })
    .from(reactions)
    .innerJoin(users, eq(users.id, reactions.userId))
    .where(and(eq(reactions.deckId, deckId), inArray(reactions.eventId, ids), enabled))
    .groupBy(reactions.eventId, reactions.reaction)
    .all()) {
    const book = books[r.eventId];
    if (book) book.reactions[r.reaction] = r.n;
  }
  if (viewer) {
    for (const r of db
      .select({ eventId: reactions.eventId, reaction: reactions.reaction })
      .from(reactions)
      .where(
        and(
          eq(reactions.deckId, deckId),
          eq(reactions.userId, viewer),
          inArray(reactions.eventId, ids),
        ),
      )
      .all()) {
      const book = books[r.eventId];
      if (book) book.mine = r.reaction;
    }
  }
  const shown = viewer
    ? or(eq(guestPosts.status, 'approved'), eq(guestPosts.userId, viewer))
    : eq(guestPosts.status, 'approved');
  for (const r of db
    .select({ post: guestPosts, name: users.name })
    .from(guestPosts)
    .innerJoin(users, eq(users.id, guestPosts.userId))
    .where(
      and(
        eq(guestPosts.deckId, deckId),
        eq(guestPosts.kind, 'greeting'),
        inArray(guestPosts.eventId, ids),
        shown,
        enabled,
      ),
    )
    .orderBy(asc(guestPosts.createdAt))
    .all()) {
    const greeting: PublicGreeting = {
      id: r.post.id,
      name: r.name,
      text: r.post.text,
      at: r.post.createdAt.toISOString(),
      mine: r.post.userId === viewer,
      status: r.post.status,
    };
    books[r.post.eventId]?.greetings.push(greeting);
  }
  return books;
}

/** An approved greeting, the only kind a visitor can report (M38); null for any other. */
export const reportableGreeting = (db: Db, id: string) =>
  db
    .select({ id: guestPosts.id, deckId: guestPosts.deckId, eventId: guestPosts.eventId })
    .from(guestPosts)
    .where(
      and(
        eq(guestPosts.id, id),
        eq(guestPosts.kind, 'greeting'),
        eq(guestPosts.status, 'approved'),
      ),
    )
    .get() ?? null;

/** Someone's photographs on a deck (M33): how many in all, and how many still wait. */
export function guestPhotoCounts(
  db: Db,
  deckId: string,
  userId: string,
): { total: number; pending: number } {
  const rows = db
    .select({ status: guestPosts.status, n: count() })
    .from(guestPosts)
    .where(
      and(
        eq(guestPosts.deckId, deckId),
        eq(guestPosts.userId, userId),
        eq(guestPosts.kind, 'photo'),
      ),
    )
    .groupBy(guestPosts.status)
    .all();
  return {
    total: rows.reduce((n, r) => n + r.n, 0),
    pending: rows.find((r) => r.status === 'pending')?.n ?? 0,
  };
}

/** Someone's own photographs on a moment, newest first, for their upload page. */
export function myGuestPhotos(db: Db, eventId: string, userId: string): GuestPost[] {
  return db
    .select({ post: guestPosts, name: users.name })
    .from(guestPosts)
    .innerJoin(users, eq(users.id, guestPosts.userId))
    .where(
      and(
        eq(guestPosts.eventId, eventId),
        eq(guestPosts.userId, userId),
        eq(guestPosts.kind, 'photo'),
      ),
    )
    .orderBy(asc(guestPosts.createdAt))
    .all()
    .reverse()
    .map((r) => toPost(r.post, r.name));
}

/**
 * The stored photographs from guests (M33) of a deck, a moment or a person, so their files go when
 * the rows do (a deck's, a moment's or an account's deletion cascades only the rows). A person's
 * are those not yet approved: an approved one is the deck's and stays with it.
 */
export function guestPhotoKeys(
  db: Db,
  of: { deckId: string } | { eventId: string } | { userId: string },
): string[] {
  const where =
    'deckId' in of
      ? eq(guestPosts.deckId, of.deckId)
      : 'eventId' in of
        ? eq(guestPosts.eventId, of.eventId)
        : and(eq(guestPosts.userId, of.userId), ne(guestPosts.status, 'approved'));
  return db
    .select({ photo: guestPosts.photo })
    .from(guestPosts)
    .where(and(where, eq(guestPosts.kind, 'photo')))
    .all()
    .flatMap((r) => (r.photo ? [r.photo.key] : []));
}

/** Keys looked up in one query, under a Durable Object's 100 bound values. */
export const KEYS_PER_QUERY = 90;

/**
 * Of these upload keys, those an image or a guest's post still uses: a duplicated deck or moment
 * shares its photographs' files (M33), so they stay until nothing shows them.
 */
export function uploadKeysInUse(db: Db, keys: readonly string[]): Set<string> {
  // A Durable Object's SQLite binds at most 100 values a query, and each lookup binds one a key.
  if (keys.length > KEYS_PER_QUERY) {
    const used = new Set<string>();
    for (let i = 0; i < keys.length; i += KEYS_PER_QUERY) {
      for (const key of uploadKeysInUse(db, keys.slice(i, i + KEYS_PER_QUERY))) used.add(key);
    }
    return used;
  }
  if (keys.length === 0) return new Set();
  const shown = db
    .select({ key: sql<string>`json_extract(${images.source}, '$.key')` })
    .from(images)
    .where(inArray(sql`json_extract(${images.source}, '$.key')`, [...keys]))
    .all();
  const behind = db
    .select({ key: sql<string>`json_extract(${deckImages.source}, '$.key')` })
    .from(deckImages)
    .where(inArray(sql`json_extract(${deckImages.source}, '$.key')`, [...keys]))
    .all();
  const posted = db
    .select({ key: sql<string>`json_extract(${guestPosts.photo}, '$.key')` })
    .from(guestPosts)
    .where(inArray(sql`json_extract(${guestPosts.photo}, '$.key')`, [...keys]))
    .all();
  return new Set([...shown, ...behind, ...posted].map((r) => r.key));
}

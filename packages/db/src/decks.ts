// Queries for decks and their events, scoped to the signed-in person's membership.
import {
  MAX_ALBUM,
  MAX_DECK_IMAGES,
  MAX_IMAGES,
  MAX_SLUG,
  afterDayShow,
  momentYear,
} from '@daymark/core';
import type {
  AfterDay,
  Deck,
  DeckAccess,
  DeckCreate,
  DeckEvent,
  DeckOrder,
  DeckPatch,
  EventCreate,
  EventPatch,
  GuestPhotos,
  Image,
  ImageInput,
  MemberDeck,
  ThemeOverride,
} from '@daymark/core';
import { and, asc, eq, inArray, isNull, max, or, sql, type SQLWrapper } from 'drizzle-orm';

import type { Db } from './client';
import { deckRole, insertMember, memberDeckIds, memberships, reachDeck } from './members';
import { deckImages, deckMembers, decks, events, guestPosts, images, users } from './schema';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type DeckRow = typeof decks.$inferSelect;
type EventRow = typeof events.$inferSelect;
type ImageRow = typeof images.$inferSelect;
type DeckImageRow = typeof deckImages.$inferSelect;

export const MAX_EVENTS = 100;

/** A change the data can't take; the API answers 409 with `code`. */
export class ConflictError extends Error {
  constructor(
    readonly code: 'slug-taken' | 'too-many-events',
    message: string,
  ) {
    super(message);
  }
}

/** A save based on an older version of a moment (M23); the API answers 409 with the newer one. */
export class StaleError extends Error {
  constructor(readonly event: DeckEvent) {
    super('Someone else changed this moment');
  }
}

/** A deck change based on an older version of the deck (M45); the API answers 409 with the newer one. */
export class StaleDeckError extends Error {
  constructor(readonly deck: MemberDeck) {
    super('Someone else changed this deck');
  }
}

const newId = () => crypto.randomUUID();

// Every query below takes the asking person's id and reaches only decks they are a member of
// (M23), with a role that allows what it does: a deck they aren't on looks exactly like one that
// doesn't exist.

function toImage(row: ImageRow | DeckImageRow): Image {
  return {
    id: row.id,
    source: row.source,
    ...(row.focusX === null || row.focusY === null
      ? {}
      : { focus: { x: row.focusX, y: row.focusY } }),
    ...(row.alt === null ? {} : { alt: row.alt }),
    ...(row.credit === null ? {} : { credit: row.credit }),
    ...(row.video === null ? {} : { video: row.video }),
  };
}

function toEvent(row: EventRow, imageRows: ImageRow[]): DeckEvent {
  const album = imageRows.filter((i) => i.album);
  return {
    id: row.id,
    localDateTime: row.localDateTime,
    timeZone: row.timeZone,
    ...(row.repeat === null ? {} : { repeat: row.repeat }),
    ...(row.reveal === null ? {} : { reveal: row.reveal }),
    ...(row.eyebrow === null ? {} : { eyebrow: row.eyebrow }),
    headline: row.headline,
    ...(row.arrivalText === null ? {} : { arrivalText: row.arrivalText }),
    ...(row.route === null ? {} : { route: row.route }),
    visible: row.visible,
    images: imageRows.filter((i) => !i.album).map(toImage),
    ...(row.theme === null ? {} : { theme: row.theme }),
    version: row.version,
    ...(row.memory === null ? {} : { memory: { ...row.memory, images: album.map(toImage) } }),
    ...(row.programme === null ? {} : { programme: row.programme }),
  };
}

function toDeck(
  row: DeckRow,
  eventRows: EventRow[],
  imageRows: ImageRow[],
  deckImageRows: DeckImageRow[],
): Deck {
  return {
    id: row.id,
    name: row.name,
    ...(row.description === null ? {} : { description: row.description }),
    slug: row.slug,
    enabled: row.enabled,
    showOnDashboard: row.showOnDashboard,
    access: row.access,
    discoverable: row.discoverable,
    hasPassword: row.passwordHash !== null,
    order: row.order,
    afterDay: row.afterDay,
    ...(row.archivedAt === null
      ? {}
      : { archived: { at: row.archivedAt.toISOString(), link: row.archiveLink } }),
    kioskSeconds: row.kioskSeconds,
    ...(row.moderation === null ? {} : { moderation: row.moderation }),
    ...(row.guestBook === null ? {} : { guestBook: row.guestBook }),
    ...(row.guestPhotos === null ? {} : { guestPhotos: row.guestPhotos }),
    theme: row.theme,
    version: row.version,
    images: deckImageRows.map(toImage),
    events: eventRows.map((e) =>
      toEvent(
        e,
        imageRows.filter((i) => i.eventId === e.id),
      ),
    ),
  };
}

/** Decks with how `userId` reaches each one, for the management API. */
function withMemberships(tx: Tx | Db, userId: string, list: Deck[]): MemberDeck[] {
  const found = memberships(
    tx,
    userId,
    list.map((d) => d.id),
  );
  return list.flatMap((deck) => {
    const membership = found.get(deck.id);
    return membership ? [{ ...deck, membership }] : [];
  });
}

/** One deck as `userId` reaches it, or `null`. */
function memberDeck(tx: Tx | Db, userId: string, row: DeckRow | undefined): MemberDeck | null {
  if (!row) return null;
  return withMemberships(tx, userId, loadDecks(tx, [row]))[0] ?? null;
}

function loadDecks(tx: Tx | Db, rows: DeckRow[]): Deck[] {
  if (rows.length === 0) return [];
  const eventRows = tx
    .select()
    .from(events)
    .where(
      inArray(
        events.deckId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(events.position))
    .all();
  const imageRows =
    eventRows.length === 0
      ? []
      : tx
          .select()
          .from(images)
          .where(
            inArray(
              images.eventId,
              eventRows.map((e) => e.id),
            ),
          )
          .orderBy(asc(images.position))
          .all();
  const deckImageRows = tx
    .select()
    .from(deckImages)
    .where(
      inArray(
        deckImages.deckId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(deckImages.position))
    .all();
  return rows.map((row) =>
    toDeck(
      row,
      eventRows.filter((e) => e.deckId === row.id),
      imageRows,
      deckImageRows.filter((i) => i.deckId === row.id),
    ),
  );
}

function touch(tx: Tx, deckId: string) {
  tx.update(decks).set({ updatedAt: new Date() }).where(eq(decks.id, deckId)).run();
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error as { code: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
}

/** Every deck someone is a member of, in their dashboard's order, with events and images. */
export function listDecks(db: Db, userId: string): MemberDeck[] {
  const rows = db
    .select({ deck: decks })
    .from(deckMembers)
    .innerJoin(decks, eq(decks.id, deckMembers.deckId))
    .where(eq(deckMembers.userId, userId))
    .orderBy(asc(deckMembers.position))
    .all()
    .map((r) => r.deck);
  return withMemberships(db, userId, loadDecks(db, rows));
}

/** A deck someone is a member of, in any role; `null` otherwise. */
export function getDeck(db: Db, userId: string, deckId: string): MemberDeck | null {
  return memberDeck(db, userId, reachDeck(db, userId, deckId, 'viewer'));
}

/** A deck by id for Daymark's own work (the webhook sender), never for a request: unscoped. */
export function deckById(db: Db, deckId: string): Deck | null {
  const row = db.select().from(decks).where(eq(decks.id, deckId)).get();
  return row ? (loadDecks(db, [row])[0] ?? null) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The deck behind a public address, `/d/<ref>`: a deck id or a short link. Not scoped to a person:
 * the caller decides who may see it (its members always; visitors as its access allows).
 */
export function findDeckByRef(
  db: Db,
  ref: string,
): { deck: Deck; ownerId: string; passwordHash: string | null } | null {
  const found = db
    .select({ deck: decks, banned: users.banned })
    .from(decks)
    .innerJoin(users, eq(users.id, decks.ownerId))
    .where(UUID.test(ref) ? eq(decks.id, ref) : eq(decks.slug, ref))
    .get();
  // A disabled owner's decks answer like missing ones until an admin enables them again.
  const row = found && !found.banned ? found.deck : undefined;
  const deck = row ? loadDecks(db, [row])[0] : undefined;
  return row && deck ? { deck, ownerId: row.ownerId, passwordHash: row.passwordHash } : null;
}

/**
 * Swaps a deck's password hash for the same password at a higher cost (M46), only while the old
 * one is still stored: a password changed meanwhile wins. Not scoped: the caller just checked it.
 */
export function upgradePasswordHash(db: Db, deckId: string, from: string, to: string): void {
  db.update(decks)
    .set({ passwordHash: to })
    .where(and(eq(decks.id, deckId), eq(decks.passwordHash, from)))
    .run();
}

/**
 * The decks owners let search engines find (M30) that anyone with the link may open, whose
 * maker's account isn't disabled, for the sitemap. No membership check: these are exactly the
 * decks any visitor opens by their link; what the instance allows is the caller's to check.
 */
export function discoverableDecks(db: Db): Deck[] {
  const rows = db
    .select({ deck: decks })
    .from(decks)
    .innerJoin(users, eq(users.id, decks.ownerId))
    .where(
      and(
        eq(decks.discoverable, true),
        eq(decks.enabled, true),
        eq(decks.access, 'link'),
        // An archived deck (M26) is put away, even where its link still opens it.
        isNull(decks.archivedAt),
        // An admin took it out after reports (M38).
        isNull(decks.moderation),
        or(isNull(users.banned), eq(users.banned, false)),
      ),
    )
    .all()
    .map((r) => r.deck);
  return loadDecks(db, rows);
}

/**
 * A new deck, made by `ownerId` and last on their dashboard; it starts private, enabled,
 * chronological and with the default look.
 */
export function createDeck(db: Db, ownerId: string, input: DeckCreate): MemberDeck {
  return db.transaction((tx) => {
    const now = new Date();
    const row = tx
      .insert(decks)
      .values({
        id: newId(),
        ownerId,
        name: input.name,
        description: input.description ?? null,
        slug: null,
        enabled: true,
        showOnDashboard: true,
        access: 'private',
        order: 'chronological',
        theme: input.theme ?? {},
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    insertMember(tx, row.id, ownerId, 'owner');
    input.events
      ?.slice(0, MAX_EVENTS)
      .forEach((event, position) => insertEvent(tx, row.id, position, eventValues(event)));
    const deck = memberDeck(tx, ownerId, row);
    if (!deck) throw new Error('The new deck could not be read back');
    return deck;
  });
}

/** A deck change as stored: the password arrives already hashed, never in plain text. */
export type DeckUpdate = Omit<DeckPatch, 'password'> & { passwordHash?: string | null };

/** The archive columns for an `archive` change (M26). */
function archiveColumns(archive: DeckPatch['archive']) {
  if (archive === undefined) return {};
  return archive
    ? // Changing only the link of an archived deck keeps the day it was archived.
      { archivedAt: sql`coalesce(${decks.archivedAt}, ${Date.now()})`, archiveLink: archive.link }
    : { archivedAt: null, archiveLink: true };
}

/**
 * Changes a deck for an editor or owner; `null` for anyone else. Which fields an editor may send
 * is the API's to check: only owners change who can open the deck.
 */
export function updateDeck(
  db: Db,
  userId: string,
  deckId: string,
  patch: DeckUpdate,
): MemberDeck | null {
  try {
    return db.transaction((tx) => {
      const current = reachDeck(tx, userId, deckId, 'editor');
      if (!current) return null;
      const { archive, images: list, version: base, ...fields } = patch;
      if (base !== undefined && base !== current.version) {
        const newer = memberDeck(tx, userId, current);
        if (newer) throw new StaleDeckError(newer);
      }
      // Only a deck shared by link without a password can be found (M30): sharing it any other
      // way switches that off, so sharing it by link again doesn't list it unasked.
      const unlisted = fields.access !== undefined && fields.access !== 'link';
      tx.update(decks)
        .set({
          ...fields,
          ...archiveColumns(archive),
          ...(unlisted ? { discoverable: false } : {}),
          ...(fields.guestPhotos
            ? { guestPhotos: ownMoments(tx, deckId, fields.guestPhotos) }
            : {}),
          version: sql`${decks.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(decks.id, deckId))
        .run();
      // The deck's photographs (M44) are replaced whole, as a moment's are.
      if (list) {
        tx.delete(deckImages).where(eq(deckImages.deckId, deckId)).run();
        insertDeckImages(tx, deckId, list);
      }
      return memberDeck(tx, userId, reachDeck(tx, userId, deckId, 'viewer'));
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      const free = patch.slug ? freeSlug(db, patch.slug) : null;
      throw new ConflictError(
        'slug-taken',
        `Another deck uses this short link.${free ? ` “${free}” is free.` : ''}`,
      );
    }
    throw error;
  }
}

/** The nearest short link to a taken one that no deck uses (`winter-2`), if one is soon found. */
function freeSlug(db: Db, taken: string): string | null {
  for (let n = 2; n <= 50; n++) {
    const end = `-${String(n)}`;
    const slug = taken.slice(0, MAX_SLUG - end.length).replace(/-$/, '') + end;
    if (!db.select({ id: decks.id }).from(decks).where(eq(decks.slug, slug)).get()) return slug;
  }
  return null;
}

/** Deletes a deck, for its owners only. */
export function deleteDeck(db: Db, userId: string, deckId: string): boolean {
  return db.transaction((tx) => {
    if (!reachDeck(tx, userId, deckId, 'owner')) return false;
    const removed = tx.delete(decks).where(eq(decks.id, deckId)).returning({ id: decks.id }).all();
    return removed.length > 0;
  });
}

/**
 * A copy with new ids for an editor or owner of the deck, made by them alone and placed last on
 * their dashboard, named “… (copy)”, without the short link.
 */
export function duplicateDeck(db: Db, userId: string, deckId: string): MemberDeck | null {
  return db.transaction((tx) => {
    const source = reachDeck(tx, userId, deckId, 'editor');
    if (!source) return null;
    // Only owners decide who opens a deck; an editor's copy starts private, without its password.
    const owner = deckRole(tx, userId, deckId) === 'owner';
    const [deck] = loadDecks(tx, [source]);
    if (!deck) return null;
    const now = new Date();
    const copyId = newId();
    const suffix = ' (copy)';
    tx.insert(decks)
      .values({
        ...source,
        id: copyId,
        version: 1,
        ownerId: userId,
        name: source.name.slice(0, 80 - suffix.length) + suffix,
        slug: null,
        // A copy is found by search engines only once its owner chooses so again.
        discoverable: false,
        ...(owner ? {} : { access: 'private' as const, passwordHash: null }),
        archivedAt: null,
        archiveLink: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    insertMember(tx, copyId, userId, 'owner');
    insertDeckImages(tx, copyId, deck.images ?? []);
    const copied = new Map(
      deck.events.map((event, position) => [event.id, insertEvent(tx, copyId, position, event)]),
    );
    // The moments that take guests' photographs (M33) are the copy's own.
    const chosen = source.guestPhotos?.moments;
    if (source.guestPhotos && chosen) {
      const moments = chosen.flatMap((id) => copied.get(id) ?? []);
      tx.update(decks)
        .set({ guestPhotos: { ...source.guestPhotos, moments } })
        .where(eq(decks.id, copyId))
        .run();
    }
    return memberDeck(tx, userId, reachDeck(tx, userId, copyId, 'owner'));
  });
}

/** A deck read from an export file, with its images already stored or given as URLs. */
export type DeckImport = {
  name: string;
  description?: string | undefined;
  slug: string | null;
  enabled: boolean;
  showOnDashboard: boolean;
  access: DeckAccess;
  order: DeckOrder;
  afterDay?: AfterDay | undefined;
  /** Absent (a file from before M36's pace reached the export): the default minute. */
  kioskSeconds?: number | undefined;
  theme: ThemeOverride;
  /** The deck's own photographs (M44); absent in a file from before them. */
  images?: (Image | ImageInput)[] | undefined;
  events: EventValues[];
};

/**
 * Adds an imported deck last. Its short link is kept only while no deck uses it, and a password
 * deck arrives private: the password never travels in an export.
 */
export function importDeck(db: Db, ownerId: string, input: DeckImport): MemberDeck {
  return db.transaction((tx) => {
    const taken =
      input.slug !== null &&
      tx.select({ id: decks.id }).from(decks).where(eq(decks.slug, input.slug)).get() !== undefined;
    const now = new Date();
    const id = newId();
    tx.insert(decks)
      .values({
        id,
        ownerId,
        name: input.name,
        description: input.description ?? null,
        slug: taken ? null : input.slug,
        enabled: input.enabled,
        showOnDashboard: input.showOnDashboard,
        access: input.access === 'password' ? 'private' : input.access,
        order: input.order,
        afterDay: input.afterDay ?? 'keep',
        ...(input.kioskSeconds === undefined ? {} : { kioskSeconds: input.kioskSeconds }),
        theme: input.theme,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    insertMember(tx, id, ownerId, 'owner');
    insertDeckImages(tx, id, (input.images ?? []).slice(0, MAX_DECK_IMAGES));
    input.events
      .slice(0, MAX_EVENTS)
      .forEach((event, position) => insertEvent(tx, id, position, event));
    const deck = memberDeck(tx, ownerId, reachDeck(tx, ownerId, id, 'owner'));
    if (!deck) throw new Error('The imported deck could not be read back');
    return deck;
  });
}

/**
 * Puts someone's decks (every deck they are a member of) in the given order on their dashboard;
 * false unless `ids` is exactly those decks.
 */
export function reorderDecks(db: Db, userId: string, ids: string[]): boolean {
  return db.transaction((tx) => {
    if (!sameSet(memberDeckIds(tx, userId), ids)) return false;
    ids.forEach((id, position) =>
      tx
        .update(deckMembers)
        .set({ position })
        .where(and(eq(deckMembers.deckId, id), eq(deckMembers.userId, userId)))
        .run(),
    );
    return true;
  });
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && new Set(b).size === b.length && b.every((id) => a.includes(id));
}

export type EventValues = Omit<DeckEvent, 'id' | 'images' | 'memory'> & {
  images: (Image | ImageInput)[];
  memory?: { note?: string | undefined; images: (Image | ImageInput)[] } | undefined;
};

/** A memory's note as stored; its album goes into `images`. */
const memoryColumn = (memory: EventValues['memory'] | null) =>
  memory ? (memory.note ? { note: memory.note } : {}) : null;

/** A new event as the API sends it, with the fields it left out at their defaults. */
function eventValues(input: EventCreate): EventValues {
  return {
    localDateTime: input.localDateTime,
    timeZone: input.timeZone,
    ...(input.repeat ? { repeat: input.repeat } : {}),
    ...(input.reveal ? { reveal: input.reveal } : {}),
    ...(input.eyebrow ? { eyebrow: input.eyebrow } : {}),
    headline: input.headline,
    ...(input.arrivalText ? { arrivalText: input.arrivalText } : {}),
    ...(input.route ? { route: input.route } : {}),
    visible: input.visible ?? true,
    ...(input.theme ? { theme: input.theme } : {}),
    images: input.images ?? [],
    ...(input.memory ? { memory: input.memory } : {}),
    ...(input.programme ? { programme: input.programme } : {}),
  };
}

/** The switch with only the deck's own moments among the chosen ones, each once. */
function ownMoments(tx: Tx, deckId: string, photos: GuestPhotos): GuestPhotos {
  if (!photos.moments) return photos;
  const own = new Set(
    tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.deckId, deckId))
      .all()
      .map((e) => e.id),
  );
  return { ...photos, moments: [...new Set(photos.moments)].filter((id) => own.has(id)) };
}

function insertEvent(tx: Tx, deckId: string, position: number, event: EventValues): string {
  const id = newId();
  tx.insert(events)
    .values({
      id,
      deckId,
      position,
      localDateTime: event.localDateTime,
      timeZone: event.timeZone,
      repeat: event.repeat ?? null,
      reveal: event.reveal ?? null,
      eyebrow: event.eyebrow ?? null,
      headline: event.headline,
      arrivalText: event.arrivalText ?? null,
      route: event.route ?? null,
      visible: event.visible,
      theme: event.theme ?? null,
      memory: memoryColumn(event.memory),
      programme: event.programme ?? null,
    })
    .run();
  insertImages(tx, id, event.images);
  if (event.memory) insertImages(tx, id, event.memory.images, true);
  return id;
}

function insertImages(tx: Tx, eventId: string, list: (Image | ImageInput)[], album = false) {
  list.forEach((image, position) =>
    tx
      .insert(images)
      .values({
        id: newId(),
        eventId,
        position,
        source: image.source,
        focusX: image.focus?.x ?? null,
        focusY: image.focus?.y ?? null,
        alt: image.alt ?? null,
        credit: image.credit ?? null,
        video: (image.source.kind === 'upload' && image.video) || null,
        album,
      })
      .run(),
  );
}

/** The deck's own photographs (M44), in order. */
function insertDeckImages(tx: Tx, deckId: string, list: (Image | ImageInput)[]) {
  list.forEach((image, position) =>
    tx
      .insert(deckImages)
      .values({
        id: newId(),
        deckId,
        position,
        source: image.source,
        focusX: image.focus?.x ?? null,
        focusY: image.focus?.y ?? null,
        alt: image.alt ?? null,
        credit: image.credit ?? null,
        video: (image.source.kind === 'upload' && image.video) || null,
      })
      .run(),
  );
}

function getEvent(tx: Tx, deckId: string, eventId: string): DeckEvent | null {
  const row = tx
    .select()
    .from(events)
    .where(and(eq(events.id, eventId), eq(events.deckId, deckId)))
    .get();
  if (!row) return null;
  const imageRows = tx
    .select()
    .from(images)
    .where(eq(images.eventId, row.id))
    .orderBy(asc(images.position))
    .all();
  return toEvent(row, imageRows);
}

function eventCount(tx: Tx, deckId: string): number {
  return tx.select({ id: events.id }).from(events).where(eq(events.deckId, deckId)).all().length;
}

/** Adds an event last in the deck, for its editors and owners; null for anyone else. */
export function createEvent(
  db: Db,
  userId: string,
  deckId: string,
  input: EventCreate,
): DeckEvent | null {
  return db.transaction((tx) => {
    if (!reachDeck(tx, userId, deckId, 'editor')) return null;
    const count = eventCount(tx, deckId);
    if (count >= MAX_EVENTS) {
      throw new ConflictError('too-many-events', `A deck holds at most ${MAX_EVENTS} events.`);
    }
    const last = tx
      .select({ p: max(events.position) })
      .from(events)
      .where(eq(events.deckId, deckId))
      .get();
    const id = insertEvent(tx, deckId, (last?.p ?? -1) + 1, eventValues(input));
    touch(tx, deckId);
    return getEvent(tx, deckId, id);
  });
}

/**
 * Adds several events at once (M39 import), for the deck's editors and owners: all of them or,
 * when they would take the deck past its limit, none.
 */
export function createEvents(
  db: Db,
  userId: string,
  deckId: string,
  inputs: readonly EventCreate[],
): DeckEvent[] | null {
  return db.transaction((tx) => {
    if (!reachDeck(tx, userId, deckId, 'editor')) return null;
    const room = MAX_EVENTS - eventCount(tx, deckId);
    if (inputs.length > room) {
      throw new ConflictError(
        'too-many-events',
        `A deck holds at most ${MAX_EVENTS} events; this one has room for ${Math.max(0, room)} more.`,
      );
    }
    const last = tx
      .select({ p: max(events.position) })
      .from(events)
      .where(eq(events.deckId, deckId))
      .get();
    const start = (last?.p ?? -1) + 1;
    const ids = inputs.map((input, i) => insertEvent(tx, deckId, start + i, eventValues(input)));
    touch(tx, deckId);
    return ids.flatMap((id) => getEvent(tx, deckId, id) ?? []);
  });
}

/**
 * Changes an event, for the deck's editors and owners. A patch that names the version it started
 * from is refused with `StaleError` when someone saved the event since; every save raises it.
 */
export function updateEvent(
  db: Db,
  userId: string,
  deckId: string,
  eventId: string,
  patch: EventPatch,
): DeckEvent | null {
  return db.transaction((tx) => {
    if (!reachDeck(tx, userId, deckId, 'editor')) return null;
    const current = getEvent(tx, deckId, eventId);
    if (!current) return null;
    const { images: list, version: base, memory, ...fields } = patch;
    if (base !== undefined && base !== current.version) throw new StaleError(current);
    tx.update(events)
      .set({
        ...fields,
        ...(memory === undefined ? {} : { memory: memoryColumn(memory) }),
        version: sql`${events.version} + 1`,
      })
      .where(eq(events.id, eventId))
      .run();
    // A moment's photographs and its memory's album are replaced each on their own.
    if (list) {
      tx.delete(images)
        .where(and(eq(images.eventId, eventId), eq(images.album, false)))
        .run();
      insertImages(tx, eventId, list);
    }
    if (memory !== undefined) {
      tx.delete(images)
        .where(and(eq(images.eventId, eventId), eq(images.album, true)))
        .run();
      if (memory) insertImages(tx, eventId, memory.images, true);
    }
    touch(tx, deckId);
    return getEvent(tx, deckId, eventId);
  });
}

/**
 * Adds an approved photograph from a guest (M33) after a moment's own photographs, or after its
 * memory's album (making the moment a memory if it wasn't). `full` when there is no room.
 */
export function addGuestImage(
  db: Db,
  deckId: string,
  eventId: string,
  key: string,
  alt: string | null,
  album: boolean,
): 'added' | 'full' | null {
  return db.transaction((tx) => {
    const event = getEvent(tx, deckId, eventId);
    if (!event) return null;
    const list = album ? (event.memory?.images ?? []) : event.images;
    if (list.length >= (album ? MAX_ALBUM : MAX_IMAGES)) return 'full';
    tx.insert(images)
      .values({
        id: newId(),
        eventId,
        position: list.length,
        source: { kind: 'upload', key },
        alt,
        album,
      })
      .run();
    tx.update(events)
      .set({
        version: sql`${events.version} + 1`,
        ...(album && !event.memory ? { memory: {} } : {}),
      })
      .where(eq(events.id, eventId))
      .run();
    touch(tx, deckId);
    return 'added';
  });
}

/** Takes a guest's photograph (M33) out of every moment of the deck that shows it. */
export function removeGuestImage(db: Db, deckId: string, key: string): void {
  db.transaction((tx) => {
    const removed = tx
      .delete(images)
      .where(
        and(
          sql`json_extract(${images.source}, '$.key') = ${key}`,
          inArray(
            images.eventId,
            tx.select({ id: events.id }).from(events).where(eq(events.deckId, deckId)),
          ),
        ),
      )
      .returning({ eventId: images.eventId })
      .all();
    for (const eventId of new Set(removed.map((r) => r.eventId))) {
      tx.update(events)
        .set({ version: sql`${events.version} + 1` })
        .where(eq(events.id, eventId))
        .run();
    }
    if (removed.length > 0) touch(tx, deckId);
  });
}

export function deleteEvent(db: Db, userId: string, deckId: string, eventId: string): boolean {
  return db.transaction((tx) => {
    if (!reachDeck(tx, userId, deckId, 'editor')) return false;
    const removed = tx
      .delete(events)
      .where(and(eq(events.id, eventId), eq(events.deckId, deckId)))
      .returning({ id: events.id })
      .all();
    if (removed.length > 0) touch(tx, deckId);
    return removed.length > 0;
  });
}

/** A copy with new ids, placed right after the original. */
export function duplicateEvent(
  db: Db,
  userId: string,
  deckId: string,
  eventId: string,
): DeckEvent | null {
  return db.transaction((tx) => {
    if (!reachDeck(tx, userId, deckId, 'editor')) return null;
    const source = getEvent(tx, deckId, eventId);
    if (!source) return null;
    if (eventCount(tx, deckId) >= MAX_EVENTS) {
      throw new ConflictError('too-many-events', `A deck holds at most ${MAX_EVENTS} events.`);
    }
    const order = tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.deckId, deckId))
      .orderBy(asc(events.position))
      .all()
      .map((r) => r.id);
    const at = order.indexOf(eventId) + 1;
    const { id: _ignored, version: _version, ...values } = source;
    void _ignored;
    void _version;
    const copyId = insertEvent(tx, deckId, at, values);
    order.splice(at, 0, copyId);
    order.forEach((id, position) =>
      tx.update(events).set({ position }).where(eq(events.id, id)).run(),
    );
    touch(tx, deckId);
    return getEvent(tx, deckId, copyId);
  });
}

/** Puts a deck's events in the given order; false unless `ids` is exactly its events. */
export function reorderEvents(db: Db, userId: string, deckId: string, ids: string[]): boolean {
  return db.transaction((tx) => {
    if (!reachDeck(tx, userId, deckId, 'editor')) return false;
    const current = tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.deckId, deckId))
      .all()
      .map((r) => r.id);
    if (!sameSet(current, ids)) return false;
    ids.forEach((id, position) =>
      tx.update(events).set({ position }).where(eq(events.id, id)).run(),
    );
    touch(tx, deckId);
    return true;
  });
}

/**
 * The uploads under `folder` that some moment still shows (`uploads/<owner>/<id>` keys): when an
 * account goes, the decks it shared with others may still use its pictures (M23). Counting before
 * it goes, `leaving` names the account: decks it alone owns go with it, so they keep nothing.
 */
export function uploadsInUse(
  db: Db,
  folder: string,
  { leaving }: { leaving?: string } = {},
): Set<string> {
  const stays = (deckId: SQLWrapper) =>
    leaving === undefined
      ? undefined
      : sql`${deckId} not in (
          select d.id from decks d where d.owner_id = ${leaving} and not exists (
            select 1 from deck_members m
            where m.deck_id = d.id and m.role = 'owner' and m.user_id <> ${leaving}))`;
  const rows = db
    .select({ key: sql<string>`json_extract(${images.source}, '$.key')` })
    .from(images)
    .innerJoin(events, eq(events.id, images.eventId))
    .where(
      and(
        sql`json_extract(${images.source}, '$.kind') = 'upload'`,
        sql`json_extract(${images.source}, '$.key') LIKE ${`${folder}/%`}`,
        stays(events.deckId),
      ),
    )
    .all();
  // A deck's own photographs (M44) count as shown too.
  const behind = db
    .select({ key: sql<string>`json_extract(${deckImages.source}, '$.key')` })
    .from(deckImages)
    .where(
      and(
        sql`json_extract(${deckImages.source}, '$.kind') = 'upload'`,
        sql`json_extract(${deckImages.source}, '$.key') LIKE ${`${folder}/%`}`,
        stays(deckImages.deckId),
      ),
    )
    .all();
  // Photos from guests (M33) still waiting on a deck are kept in its maker's folder too.
  const waiting = db
    .select({ key: sql<string>`json_extract(${guestPosts.photo}, '$.key')` })
    .from(guestPosts)
    .where(
      and(
        sql`json_extract(${guestPosts.photo}, '$.key') LIKE ${`${folder}/%`}`,
        stays(guestPosts.deckId),
      ),
    )
    .all();
  return new Set([...rows, ...behind, ...waiting].map((r) => r.key));
}

/** A year in review's name: `2026 in memories`. */
const REVIEW_NAME = (year: number) => `${String(year)} in memories`;

/**
 * A new private deck made from a year's memories (M26): every moment that visitors see as a
 * memory at `now`, in the decks `userId` owns or edits, oldest first, with its photographs, album
 * and note. `null` when that year has none. The new deck is theirs alone.
 */
export function makeYearInReview(
  db: Db,
  userId: string,
  year: number,
  now: number,
): MemberDeck | null {
  return db.transaction((tx) => {
    const ids = memberDeckIds(tx, userId, 'editor');
    const rows =
      ids.length === 0 ? [] : tx.select().from(decks).where(inArray(decks.id, ids)).all();
    const memories = loadDecks(tx, rows)
      .flatMap((deck) =>
        deck.events.filter(
          (event) =>
            event.visible &&
            momentYear(event) === year &&
            afterDayShow(event, deck.afterDay ?? 'keep', now) === 'memory',
        ),
      )
      .sort((a, b) => a.localDateTime.localeCompare(b.localDateTime))
      .slice(0, MAX_EVENTS);
    if (memories.length === 0) return null;
    const at = new Date(now);
    const id = newId();
    tx.insert(decks)
      .values({
        id,
        ownerId: userId,
        name: REVIEW_NAME(year),
        description: null,
        slug: null,
        enabled: true,
        showOnDashboard: true,
        access: 'private',
        order: 'chronological',
        afterDay: 'memories',
        theme: {},
        createdAt: at,
        updatedAt: at,
      })
      .run();
    insertMember(tx, id, userId, 'owner');
    memories.forEach((event, position) => {
      const { id: _id, version: _version, ...values } = event;
      void _id;
      void _version;
      insertEvent(tx, id, position, { ...values, memory: event.memory ?? { images: [] } });
    });
    return memberDeck(tx, userId, reachDeck(tx, userId, id, 'owner'));
  });
}

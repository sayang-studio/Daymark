import type {
  Deck,
  DeckAccess,
  DeckCreate,
  DeckEvent,
  DeckOrder,
  DeckPatch,
  EventCreate,
  EventPatch,
  Image,
  ImageInput,
  ThemeOverride,
} from '@daymark/core';
import { and, asc, eq, inArray, max } from 'drizzle-orm';

import type { Db } from './client';
import { decks, events, images, users } from './schema';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type DeckRow = typeof decks.$inferSelect;
type EventRow = typeof events.$inferSelect;
type ImageRow = typeof images.$inferSelect;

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

const newId = () => crypto.randomUUID();

// Every query below takes the owner's id and never returns or touches another owner's rows: a
// deck someone else owns looks exactly like one that doesn't exist.

function toImage(row: ImageRow): Image {
  return {
    id: row.id,
    source: row.source,
    ...(row.focusX === null || row.focusY === null
      ? {}
      : { focus: { x: row.focusX, y: row.focusY } }),
    ...(row.alt === null ? {} : { alt: row.alt }),
    ...(row.credit === null ? {} : { credit: row.credit }),
  };
}

function toEvent(row: EventRow, imageRows: ImageRow[]): DeckEvent {
  return {
    id: row.id,
    localDateTime: row.localDateTime,
    timeZone: row.timeZone,
    ...(row.repeat === null ? {} : { repeat: row.repeat }),
    ...(row.eyebrow === null ? {} : { eyebrow: row.eyebrow }),
    headline: row.headline,
    ...(row.arrivalText === null ? {} : { arrivalText: row.arrivalText }),
    ...(row.route === null ? {} : { route: row.route }),
    visible: row.visible,
    images: imageRows.map(toImage),
    ...(row.theme === null ? {} : { theme: row.theme }),
  };
}

function toDeck(row: DeckRow, eventRows: EventRow[], imageRows: ImageRow[]): Deck {
  return {
    id: row.id,
    name: row.name,
    ...(row.description === null ? {} : { description: row.description }),
    slug: row.slug,
    enabled: row.enabled,
    showOnDashboard: row.showOnDashboard,
    access: row.access,
    hasPassword: row.passwordHash !== null,
    order: row.order,
    theme: row.theme,
    events: eventRows.map((e) =>
      toEvent(
        e,
        imageRows.filter((i) => i.eventId === e.id),
      ),
    ),
  };
}

function ownedDeck(tx: Tx | Db, ownerId: string, deckId: string): DeckRow | undefined {
  return tx
    .select()
    .from(decks)
    .where(and(eq(decks.id, deckId), eq(decks.ownerId, ownerId)))
    .get();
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
  return rows.map((row) =>
    toDeck(
      row,
      eventRows.filter((e) => e.deckId === row.id),
      imageRows,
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

/** The owner's decks, in their order, with events and images. */
export function listDecks(db: Db, ownerId: string): Deck[] {
  const rows = db
    .select()
    .from(decks)
    .where(eq(decks.ownerId, ownerId))
    .orderBy(asc(decks.position))
    .all();
  return loadDecks(db, rows);
}

export function getDeck(db: Db, ownerId: string, deckId: string): Deck | null {
  const row = ownedDeck(db, ownerId, deckId);
  return row ? (loadDecks(db, [row])[0] ?? null) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The deck behind a public address, `/d/<ref>`: a deck id or a short link. Not scoped to an owner:
 * the caller decides who may see it (the owner always; visitors as its access allows).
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

/** A new deck goes last; it starts private, enabled, chronological and with the default look. */
export function createDeck(db: Db, ownerId: string, input: DeckCreate): Deck {
  return db.transaction((tx) => {
    const last = tx
      .select({ p: max(decks.position) })
      .from(decks)
      .where(eq(decks.ownerId, ownerId))
      .get();
    const now = new Date();
    const row = tx
      .insert(decks)
      .values({
        id: newId(),
        ownerId,
        position: (last?.p ?? -1) + 1,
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
    if (!input.events?.length) return toDeck(row, [], []);
    input.events
      .slice(0, MAX_EVENTS)
      .forEach((event, position) => insertEvent(tx, row.id, position, eventValues(event)));
    const deck = loadDecks(tx, [row])[0];
    if (!deck) throw new Error('The new deck could not be read back');
    return deck;
  });
}

/** A deck change as stored: the password arrives already hashed, never in plain text. */
export type DeckUpdate = Omit<DeckPatch, 'password'> & { passwordHash?: string | null };

export function updateDeck(
  db: Db,
  ownerId: string,
  deckId: string,
  patch: DeckUpdate,
): Deck | null {
  try {
    return db.transaction((tx) => {
      if (!ownedDeck(tx, ownerId, deckId)) return null;
      tx.update(decks)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(decks.id, deckId))
        .run();
      const row = ownedDeck(tx, ownerId, deckId);
      return row ? (loadDecks(tx, [row])[0] ?? null) : null;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError('slug-taken', 'That short link is already in use.');
    }
    throw error;
  }
}

export function deleteDeck(db: Db, ownerId: string, deckId: string): boolean {
  const removed = db
    .delete(decks)
    .where(and(eq(decks.id, deckId), eq(decks.ownerId, ownerId)))
    .returning({ id: decks.id })
    .all();
  return removed.length > 0;
}

/** A copy with new ids, placed last, named “… (copy)”, without the short link. */
export function duplicateDeck(db: Db, ownerId: string, deckId: string): Deck | null {
  return db.transaction((tx) => {
    const source = ownedDeck(tx, ownerId, deckId);
    if (!source) return null;
    const [deck] = loadDecks(tx, [source]);
    if (!deck) return null;
    const last = tx
      .select({ p: max(decks.position) })
      .from(decks)
      .where(eq(decks.ownerId, ownerId))
      .get();
    const now = new Date();
    const copyId = newId();
    const suffix = ' (copy)';
    tx.insert(decks)
      .values({
        ...source,
        id: copyId,
        position: (last?.p ?? -1) + 1,
        name: source.name.slice(0, 80 - suffix.length) + suffix,
        slug: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    deck.events.forEach((event, position) => insertEvent(tx, copyId, position, event));
    const row = ownedDeck(tx, ownerId, copyId);
    return row ? (loadDecks(tx, [row])[0] ?? null) : null;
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
  theme: ThemeOverride;
  events: EventValues[];
};

/**
 * Adds an imported deck last. Its short link is kept only while no deck uses it, and a password
 * deck arrives private: the password never travels in an export.
 */
export function importDeck(db: Db, ownerId: string, input: DeckImport): Deck {
  return db.transaction((tx) => {
    const last = tx
      .select({ p: max(decks.position) })
      .from(decks)
      .where(eq(decks.ownerId, ownerId))
      .get();
    const taken =
      input.slug !== null &&
      tx.select({ id: decks.id }).from(decks).where(eq(decks.slug, input.slug)).get() !== undefined;
    const now = new Date();
    const id = newId();
    tx.insert(decks)
      .values({
        id,
        ownerId,
        position: (last?.p ?? -1) + 1,
        name: input.name,
        description: input.description ?? null,
        slug: taken ? null : input.slug,
        enabled: input.enabled,
        showOnDashboard: input.showOnDashboard,
        access: input.access === 'password' ? 'private' : input.access,
        order: input.order,
        theme: input.theme,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    input.events
      .slice(0, MAX_EVENTS)
      .forEach((event, position) => insertEvent(tx, id, position, event));
    const row = ownedDeck(tx, ownerId, id);
    const deck = row ? loadDecks(tx, [row])[0] : undefined;
    if (!deck) throw new Error('The imported deck could not be read back');
    return deck;
  });
}

/** Puts the owner's decks in the given order; false unless `ids` is exactly their decks. */
export function reorderDecks(db: Db, ownerId: string, ids: string[]): boolean {
  return db.transaction((tx) => {
    const owned = tx
      .select({ id: decks.id })
      .from(decks)
      .where(eq(decks.ownerId, ownerId))
      .all()
      .map((r) => r.id);
    if (!sameSet(owned, ids)) return false;
    ids.forEach((id, position) => tx.update(decks).set({ position }).where(eq(decks.id, id)).run());
    return true;
  });
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && new Set(b).size === b.length && b.every((id) => a.includes(id));
}

export type EventValues = Omit<DeckEvent, 'id' | 'images'> & { images: (Image | ImageInput)[] };

/** A new event as the API sends it, with the fields it left out at their defaults. */
function eventValues(input: EventCreate): EventValues {
  return {
    localDateTime: input.localDateTime,
    timeZone: input.timeZone,
    ...(input.repeat ? { repeat: input.repeat } : {}),
    ...(input.eyebrow ? { eyebrow: input.eyebrow } : {}),
    headline: input.headline,
    ...(input.arrivalText ? { arrivalText: input.arrivalText } : {}),
    ...(input.route ? { route: input.route } : {}),
    visible: input.visible ?? true,
    ...(input.theme ? { theme: input.theme } : {}),
    images: input.images ?? [],
  };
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
      eyebrow: event.eyebrow ?? null,
      headline: event.headline,
      arrivalText: event.arrivalText ?? null,
      route: event.route ?? null,
      visible: event.visible,
      theme: event.theme ?? null,
    })
    .run();
  insertImages(tx, id, event.images);
  return id;
}

function insertImages(tx: Tx, eventId: string, list: (Image | ImageInput)[]) {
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

/** Adds an event last in the deck; null when the deck isn't the owner's. */
export function createEvent(
  db: Db,
  ownerId: string,
  deckId: string,
  input: EventCreate,
): DeckEvent | null {
  return db.transaction((tx) => {
    if (!ownedDeck(tx, ownerId, deckId)) return null;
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

export function updateEvent(
  db: Db,
  ownerId: string,
  deckId: string,
  eventId: string,
  patch: EventPatch,
): DeckEvent | null {
  return db.transaction((tx) => {
    if (!ownedDeck(tx, ownerId, deckId) || !getEvent(tx, deckId, eventId)) return null;
    const { images: list, ...fields } = patch;
    if (Object.keys(fields).length > 0) {
      tx.update(events).set(fields).where(eq(events.id, eventId)).run();
    }
    if (list) {
      tx.delete(images).where(eq(images.eventId, eventId)).run();
      insertImages(tx, eventId, list);
    }
    touch(tx, deckId);
    return getEvent(tx, deckId, eventId);
  });
}

export function deleteEvent(db: Db, ownerId: string, deckId: string, eventId: string): boolean {
  return db.transaction((tx) => {
    if (!ownedDeck(tx, ownerId, deckId)) return false;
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
  ownerId: string,
  deckId: string,
  eventId: string,
): DeckEvent | null {
  return db.transaction((tx) => {
    if (!ownedDeck(tx, ownerId, deckId)) return null;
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
    const { id: _ignored, ...values } = source;
    void _ignored;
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
export function reorderEvents(db: Db, ownerId: string, deckId: string, ids: string[]): boolean {
  return db.transaction((tx) => {
    if (!ownedDeck(tx, ownerId, deckId)) return false;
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

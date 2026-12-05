// The image library (M6, collections as records since M43). Only admins change it; the server
// checks the role before calling anything here that writes.
import type { CollectionPatch, LibraryCollection, LibraryImage } from '@daymark/core';
import { and, asc, eq, inArray, max, sql } from 'drizzle-orm';

import type { Db } from './client';
import { libraryCollections, libraryImages } from './schema';

type Row = typeof libraryImages.$inferSelect;
type CollectionRow = typeof libraryCollections.$inferSelect;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** A Durable Object's SQLite binds at most 100 values a query; lists go in slices below that. */
const SLICE = 90;
function slices<T>(list: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += SLICE) out.push(list.slice(i, i + SLICE));
  return out;
}

function toLibraryImage(row: Row, collection: string): LibraryImage {
  return {
    id: row.id,
    key: row.key,
    collectionId: row.collectionId,
    collection,
    ...(row.alt ? { alt: row.alt } : {}),
    ...(row.focusX !== null && row.focusY !== null
      ? { focus: { x: row.focusX, y: row.focusY } }
      : {}),
    width: row.width,
    height: row.height,
  };
}

/** Every library image, by collection in the library's order and then in its own order. */
export function listLibrary(db: Db | Tx): LibraryImage[] {
  return db
    .select({ image: libraryImages, name: libraryCollections.name })
    .from(libraryImages)
    .innerJoin(libraryCollections, eq(libraryCollections.id, libraryImages.collectionId))
    .orderBy(asc(libraryCollections.position), asc(libraryImages.position))
    .all()
    .map((r) => toLibraryImage(r.image, r.name));
}

export function getLibraryImage(db: Db | Tx, id: string): LibraryImage | null {
  const row = db
    .select({ image: libraryImages, name: libraryCollections.name })
    .from(libraryImages)
    .innerJoin(libraryCollections, eq(libraryCollections.id, libraryImages.collectionId))
    .where(eq(libraryImages.id, id))
    .get();
  return row ? toLibraryImage(row.image, row.name) : null;
}

/** Whether a storage key belongs to the library; events may only point at keys that do. */
export function libraryHasKey(db: Db, key: string): boolean {
  return !!db
    .select({ id: libraryImages.id })
    .from(libraryImages)
    .where(eq(libraryImages.key, key))
    .get();
}

// Collections

/** Every collection in the library's order, with its count and the picture that stands for it. */
export function listCollections(db: Db | Tx): LibraryCollection[] {
  const rows = db
    .select()
    .from(libraryCollections)
    .orderBy(asc(libraryCollections.position), asc(libraryCollections.name))
    .all();
  const images = db.select().from(libraryImages).orderBy(asc(libraryImages.position)).all();
  return rows.map((row) => toCollection(row, images));
}

export function getCollection(db: Db | Tx, id: string): LibraryCollection | null {
  const row = db.select().from(libraryCollections).where(eq(libraryCollections.id, id)).get();
  if (!row) return null;
  const images = db
    .select()
    .from(libraryImages)
    .where(eq(libraryImages.collectionId, id))
    .orderBy(asc(libraryImages.position))
    .all();
  return toCollection(row, images);
}

function toCollection(row: CollectionRow, images: readonly Row[]): LibraryCollection {
  const own = images.filter((i) => i.collectionId === row.id);
  const shown = own.find((i) => i.id === row.coverId) ?? own[0];
  return {
    id: row.id,
    name: row.name,
    ...(row.description ? { description: row.description } : {}),
    position: row.position,
    coverId: row.coverId,
    cover: shown
      ? {
          id: shown.id,
          key: shown.key,
          ...(shown.focusX !== null && shown.focusY !== null
            ? { focus: { x: shown.focusX, y: shown.focusY } }
            : {}),
          ...(shown.alt ? { alt: shown.alt } : {}),
        }
      : null,
    count: own.length,
  };
}

/** The collection with this name, whatever its letter case: names are told apart by people. */
function findByName(db: Db | Tx, name: string, except?: string): CollectionRow | undefined {
  return db
    .select()
    .from(libraryCollections)
    .where(sql`lower(${libraryCollections.name}) = lower(${name})`)
    .all()
    .find((r) => r.id !== except);
}

/** A new collection at the end of the library, or `'taken'` when one has that name already. */
export function createCollection(
  db: Db,
  input: { name: string; description?: string | undefined },
): LibraryCollection | 'taken' {
  return db.transaction((tx) => {
    if (findByName(tx, input.name)) return 'taken';
    return insertCollection(tx, input);
  });
}

function insertCollection(
  tx: Db | Tx,
  input: { name: string; description?: string | undefined },
): LibraryCollection {
  const last = tx
    .select({ n: max(libraryCollections.position) })
    .from(libraryCollections)
    .get();
  const row = tx
    .insert(libraryCollections)
    .values({
      id: crypto.randomUUID(),
      name: input.name,
      description: input.description ?? null,
      position: (last?.n ?? -1) + 1,
    })
    .returning()
    .get();
  return toCollection(row, []);
}

/** The collection named so, made at the end of the library when there is none. */
export function ensureCollection(db: Db | Tx, name: string): LibraryCollection {
  const found = findByName(db, name);
  if (found) return getCollection(db, found.id) as LibraryCollection;
  return insertCollection(db, { name });
}

/**
 * Renames, describes or sets the cover of a collection. `'taken'`: another collection has the
 * name; `'cover'`: the cover isn't one of its images.
 */
export function updateCollection(
  db: Db,
  id: string,
  patch: CollectionPatch,
): LibraryCollection | null | 'taken' | 'cover' {
  return db.transaction((tx) => {
    const row = tx.select().from(libraryCollections).where(eq(libraryCollections.id, id)).get();
    if (!row) return null;
    const values: Partial<CollectionRow> = {};
    if (patch.name !== undefined) {
      if (findByName(tx, patch.name, id)) return 'taken';
      values.name = patch.name;
    }
    if (patch.description !== undefined) values.description = patch.description || null;
    if (patch.coverId !== undefined) {
      if (patch.coverId !== null) {
        const image = tx
          .select({ id: libraryImages.id })
          .from(libraryImages)
          .where(and(eq(libraryImages.id, patch.coverId), eq(libraryImages.collectionId, id)))
          .get();
        if (!image) return 'cover';
      }
      values.coverId = patch.coverId;
    }
    if (Object.keys(values).length > 0) {
      tx.update(libraryCollections).set(values).where(eq(libraryCollections.id, id)).run();
    }
    return getCollection(tx, id);
  });
}

/** Puts the collections in a new order: every id exactly once. */
export function reorderCollections(db: Db, ids: string[]): boolean {
  return db.transaction((tx) => {
    const current = tx.select({ id: libraryCollections.id }).from(libraryCollections).all();
    if (
      !sameSet(
        current.map((r) => r.id),
        ids,
      )
    )
      return false;
    ids.forEach((cid, position) =>
      tx.update(libraryCollections).set({ position }).where(eq(libraryCollections.id, cid)).run(),
    );
    return true;
  });
}

/**
 * Deletes a collection. One that holds images is deleted only with `moveTo`, another collection
 * its images go to the end of, in their order; `'not-empty'` otherwise.
 */
export function deleteCollection(
  db: Db,
  id: string,
  moveTo?: string,
): 'deleted' | 'not-found' | 'not-empty' | 'bad-target' {
  return db.transaction((tx) => {
    const row = tx.select().from(libraryCollections).where(eq(libraryCollections.id, id)).get();
    if (!row) return 'not-found';
    const held = tx
      .select({ id: libraryImages.id })
      .from(libraryImages)
      .where(eq(libraryImages.collectionId, id))
      .orderBy(asc(libraryImages.position))
      .all()
      .map((r) => r.id);
    if (held.length > 0) {
      if (!moveTo) return 'not-empty';
      if (moveTo === id || !collectionExists(tx, moveTo)) return 'bad-target';
      appendTo(tx, moveTo, held);
    }
    tx.delete(libraryCollections).where(eq(libraryCollections.id, id)).run();
    return 'deleted';
  });
}

function collectionExists(tx: Db | Tx, id: string): boolean {
  return !!tx
    .select({ id: libraryCollections.id })
    .from(libraryCollections)
    .where(eq(libraryCollections.id, id))
    .get();
}

/** Moves images to the end of a collection, in the order given; a cover that leaves is cleared. */
function appendTo(tx: Db | Tx, collectionId: string, ids: readonly string[]): void {
  if (ids.length === 0) return;
  for (const slice of slices(ids)) {
    tx.update(libraryCollections)
      .set({ coverId: null })
      .where(
        and(
          inArray(libraryCollections.coverId, slice),
          sql`${libraryCollections.id} <> ${collectionId}`,
        ),
      )
      .run();
  }
  const last = tx
    .select({ n: max(libraryImages.position) })
    .from(libraryImages)
    .where(eq(libraryImages.collectionId, collectionId))
    .get();
  let position = (last?.n ?? -1) + 1;
  for (const id of ids) {
    const image = tx
      .select({ collectionId: libraryImages.collectionId })
      .from(libraryImages)
      .where(eq(libraryImages.id, id))
      .get();
    // Already there: it keeps its place.
    if (!image || image.collectionId === collectionId) continue;
    tx.update(libraryImages)
      .set({ collectionId, position: position++ })
      .where(eq(libraryImages.id, id))
      .run();
  }
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && new Set(b).size === b.length && a.every((id) => b.includes(id));
}

// Images

export function addLibraryImage(
  db: Db,
  input: { key: string; collectionId: string; alt?: string; width: number; height: number },
): LibraryImage | null {
  return db.transaction((tx) => {
    if (!collectionExists(tx, input.collectionId)) return null;
    const last = tx
      .select({ n: max(libraryImages.position) })
      .from(libraryImages)
      .where(eq(libraryImages.collectionId, input.collectionId))
      .get();
    const row = tx
      .insert(libraryImages)
      .values({
        id: crypto.randomUUID(),
        key: input.key,
        collectionId: input.collectionId,
        position: (last?.n ?? -1) + 1,
        alt: input.alt ?? null,
        width: input.width,
        height: input.height,
      })
      .returning()
      .get();
    return getLibraryImage(tx, row.id);
  });
}

/**
 * Changes an image's description or focus, or moves it to the end of another collection.
 * `'collection'`: no such collection to move it to.
 */
export function updateLibraryImage(
  db: Db,
  id: string,
  patch: {
    collectionId?: string | undefined;
    alt?: string | null | undefined;
    focus?: { x: number; y: number } | null | undefined;
  },
): LibraryImage | null | 'collection' {
  return db.transaction((tx) => {
    if (!getLibraryImage(tx, id)) return null;
    if (patch.collectionId !== undefined) {
      if (!collectionExists(tx, patch.collectionId)) return 'collection';
      appendTo(tx, patch.collectionId, [id]);
    }
    const values: Partial<Row> = {};
    if (patch.alt !== undefined) values.alt = patch.alt;
    if (patch.focus !== undefined) {
      values.focusX = patch.focus?.x ?? null;
      values.focusY = patch.focus?.y ?? null;
    }
    if (Object.keys(values).length > 0) {
      tx.update(libraryImages).set(values).where(eq(libraryImages.id, id)).run();
    }
    return getLibraryImage(tx, id);
  });
}

/** Moves several images to the end of a collection; `false` when it or an image isn't there. */
export function moveLibraryImages(db: Db, ids: string[], collectionId: string): boolean {
  return db.transaction((tx) => {
    if (!collectionExists(tx, collectionId)) return false;
    const unique = [...new Set(ids)];
    const found = slices(unique).flatMap((slice) =>
      tx
        .select({ id: libraryImages.id })
        .from(libraryImages)
        .where(inArray(libraryImages.id, slice))
        .all(),
    );
    if (found.length !== unique.length) return false;
    appendTo(tx, collectionId, unique);
    return true;
  });
}

/** Puts a collection's images in a new order: every id of it exactly once. */
export function reorderLibraryImages(db: Db, collectionId: string, ids: string[]): boolean {
  return db.transaction((tx) => {
    const current = tx
      .select({ id: libraryImages.id })
      .from(libraryImages)
      .where(eq(libraryImages.collectionId, collectionId))
      .all();
    if (current.length === 0 && !collectionExists(tx, collectionId)) return false;
    if (
      !sameSet(
        current.map((r) => r.id),
        ids,
      )
    )
      return false;
    ids.forEach((iid, position) =>
      tx.update(libraryImages).set({ position }).where(eq(libraryImages.id, iid)).run(),
    );
    return true;
  });
}

/** Removes the entry and returns it, so the caller can delete its files. */
export function deleteLibraryImage(db: Db, id: string): LibraryImage | null {
  return deleteLibraryImages(db, [id])[0] ?? null;
}

/** Removes the entries that exist and returns them, so the caller can delete their files. */
export function deleteLibraryImages(db: Db, ids: string[]): LibraryImage[] {
  return db.transaction((tx) => {
    const found = ids.flatMap((id) => {
      const image = getLibraryImage(tx, id);
      return image ? [image] : [];
    });
    for (const slice of slices(found.map((i) => i.id))) {
      tx.delete(libraryImages).where(inArray(libraryImages.id, slice)).run();
    }
    return found;
  });
}

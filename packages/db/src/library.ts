import { randomUUID } from 'node:crypto';

import type { LibraryImage, LibraryPatch } from '@daymark/core';
import { asc, eq, max } from 'drizzle-orm';

import type { Db } from './client';
import { libraryImages } from './schema';

type Row = typeof libraryImages.$inferSelect;

function toLibraryImage(row: Row): LibraryImage {
  return {
    id: row.id,
    key: row.key,
    collection: row.collection,
    ...(row.alt ? { alt: row.alt } : {}),
    ...(row.focusX !== null && row.focusY !== null
      ? { focus: { x: row.focusX, y: row.focusY } }
      : {}),
    width: row.width,
    height: row.height,
  };
}

/** Every library image, by collection and then in order. */
export function listLibrary(db: Db): LibraryImage[] {
  return db
    .select()
    .from(libraryImages)
    .orderBy(asc(libraryImages.collection), asc(libraryImages.position))
    .all()
    .map(toLibraryImage);
}

export function getLibraryImage(db: Db, id: string): LibraryImage | null {
  const row = db.select().from(libraryImages).where(eq(libraryImages.id, id)).get();
  return row ? toLibraryImage(row) : null;
}

/** Whether a storage key belongs to the library; events may only point at keys that do. */
export function libraryHasKey(db: Db, key: string): boolean {
  return !!db
    .select({ id: libraryImages.id })
    .from(libraryImages)
    .where(eq(libraryImages.key, key))
    .get();
}

export function addLibraryImage(
  db: Db,
  input: { key: string; collection: string; alt?: string; width: number; height: number },
): LibraryImage {
  const last = db
    .select({ n: max(libraryImages.position) })
    .from(libraryImages)
    .where(eq(libraryImages.collection, input.collection))
    .get();
  const row = db
    .insert(libraryImages)
    .values({
      id: randomUUID(),
      key: input.key,
      collection: input.collection,
      position: (last?.n ?? -1) + 1,
      alt: input.alt ?? null,
      width: input.width,
      height: input.height,
    })
    .returning()
    .get();
  return toLibraryImage(row);
}

export function updateLibraryImage(db: Db, id: string, patch: LibraryPatch): LibraryImage | null {
  const values: Partial<Row> = {};
  if (patch.collection !== undefined) values.collection = patch.collection;
  if (patch.alt !== undefined) values.alt = patch.alt;
  if (patch.focus !== undefined) {
    values.focusX = patch.focus?.x ?? null;
    values.focusY = patch.focus?.y ?? null;
  }
  if (Object.keys(values).length > 0) {
    db.update(libraryImages).set(values).where(eq(libraryImages.id, id)).run();
  }
  return getLibraryImage(db, id);
}

/** Removes the entry and returns it, so the caller can delete its files. */
export function deleteLibraryImage(db: Db, id: string): LibraryImage | null {
  const row = db.delete(libraryImages).where(eq(libraryImages.id, id)).returning().get();
  return row ? toLibraryImage(row) : null;
}

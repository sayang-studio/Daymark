// Tests for the image library's collections.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type Db } from './client';
import {
  addLibraryImage,
  createCollection,
  deleteCollection,
  deleteLibraryImage,
  deleteLibraryImages,
  ensureCollection,
  getCollection,
  libraryHasKey,
  listCollections,
  listLibrary,
  moveLibraryImages,
  reorderCollections,
  reorderLibraryImages,
  updateCollection,
  updateLibraryImage,
} from './library';

let db: Db;
let close: () => void;
beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
});
afterEach(() => close());

function collection(name: string) {
  const made = createCollection(db, { name });
  if (made === 'taken') throw new Error('taken');
  return made;
}

function image(key: string, collectionId: string, alt?: string) {
  const added = addLibraryImage(db, {
    key,
    collectionId,
    width: 10,
    height: 5,
    ...(alt ? { alt } : {}),
  });
  if (!added) throw new Error('no collection');
  return added;
}

describe('library collections', () => {
  it('are made first, in order, with unique names whatever their case', () => {
    const winter = collection('Winter');
    const travel = collection('Travel');
    expect(createCollection(db, { name: 'winter' })).toBe('taken');
    expect(listCollections(db).map((c) => [c.name, c.position, c.count, c.cover])).toEqual([
      ['Winter', 0, 0, null],
      ['Travel', 1, 0, null],
    ]);
    expect(reorderCollections(db, [travel.id, winter.id])).toBe(true);
    expect(reorderCollections(db, [travel.id])).toBe(false);
    expect(listCollections(db).map((c) => c.name)).toEqual(['Travel', 'Winter']);
    expect(ensureCollection(db, 'TRAVEL').id).toBe(travel.id);
    expect(ensureCollection(db, 'Weddings').position).toBe(2);
  });

  it('keep their images in order, and renaming carries them along', () => {
    const winter = collection('Winter');
    const travel = collection('Travel');
    const a = image('library/a', winter.id);
    image('library/b', travel.id, 'Sea');
    const c = image('library/c', winter.id);
    expect(addLibraryImage(db, { key: 'x', collectionId: 'nope', width: 1, height: 1 })).toBeNull();
    expect(listLibrary(db).map((i) => [i.collection, i.key])).toEqual([
      ['Winter', 'library/a'],
      ['Winter', 'library/c'],
      ['Travel', 'library/b'],
    ]);
    expect(libraryHasKey(db, 'library/a')).toBe(true);
    expect(libraryHasKey(db, 'library/zzz')).toBe(false);

    expect(updateCollection(db, winter.id, { name: 'travel' })).toBe('taken');
    expect(updateCollection(db, winter.id, { name: 'Snow and lights' })).toMatchObject({
      name: 'Snow and lights',
      count: 2,
    });
    expect(listLibrary(db).filter((i) => i.collection === 'Snow and lights')).toHaveLength(2);

    expect(reorderLibraryImages(db, winter.id, [c.id, a.id])).toBe(true);
    expect(reorderLibraryImages(db, winter.id, [c.id])).toBe(false);
    expect(listLibrary(db).map((i) => i.key)).toEqual(['library/c', 'library/a', 'library/b']);
  });

  it('have a cover: one of their own images, else the first', () => {
    const winter = collection('Winter');
    const travel = collection('Travel');
    const a = image('library/a', winter.id);
    const b = image('library/b', winter.id);
    const t = image('library/t', travel.id);
    expect(getCollection(db, winter.id)?.cover?.id).toBe(a.id);
    expect(updateCollection(db, winter.id, { coverId: t.id })).toBe('cover');
    expect(updateCollection(db, winter.id, { coverId: b.id })).toMatchObject({
      coverId: b.id,
      cover: { id: b.id, key: 'library/b' },
    });
    // Moving the cover away clears it; deleting an image does too.
    expect(moveLibraryImages(db, [b.id], travel.id)).toBe(true);
    expect(getCollection(db, winter.id)).toMatchObject({ coverId: null, cover: { id: a.id } });
    updateCollection(db, travel.id, { coverId: b.id });
    deleteLibraryImage(db, b.id);
    expect(getCollection(db, travel.id)).toMatchObject({ coverId: null, cover: { id: t.id } });
  });

  it('move images, one or several, to the end of another collection', () => {
    const winter = collection('Winter');
    const travel = collection('Travel');
    const a = image('library/a', winter.id);
    const b = image('library/b', winter.id);
    image('library/t', travel.id);
    const moved = updateLibraryImage(db, a.id, {
      collectionId: travel.id,
      focus: { x: 0.2, y: 0.8 },
    });
    expect(moved).toMatchObject({ collection: 'Travel', focus: { x: 0.2, y: 0.8 } });
    expect(updateLibraryImage(db, a.id, { collectionId: 'nope' })).toBe('collection');
    expect(updateLibraryImage(db, a.id, { focus: null, alt: 'Snow' })).not.toHaveProperty('focus');
    expect(listLibrary(db).map((i) => i.key)).toEqual(['library/b', 'library/t', 'library/a']);

    expect(moveLibraryImages(db, [b.id, 'nope'], travel.id)).toBe(false);
    expect(moveLibraryImages(db, [b.id], 'nope')).toBe(false);
    expect(moveLibraryImages(db, [b.id, a.id], travel.id)).toBe(true);
    expect(listLibrary(db).map((i) => i.key)).toEqual(['library/t', 'library/a', 'library/b']);
  });

  it('delete only when empty, or after moving their images', () => {
    const winter = collection('Winter');
    const travel = collection('Travel');
    image('library/a', winter.id);
    image('library/t', travel.id);
    expect(deleteCollection(db, winter.id)).toBe('not-empty');
    expect(deleteCollection(db, winter.id, winter.id)).toBe('bad-target');
    expect(deleteCollection(db, winter.id, 'nope')).toBe('bad-target');
    expect(deleteCollection(db, winter.id, travel.id)).toBe('deleted');
    expect(listLibrary(db).map((i) => [i.collection, i.key])).toEqual([
      ['Travel', 'library/t'],
      ['Travel', 'library/a'],
    ]);
    const empty = collection('Empty');
    expect(deleteCollection(db, empty.id)).toBe('deleted');
    expect(deleteCollection(db, empty.id)).toBe('not-found');
  });

  it('delete several images at once and hand them back for their files', () => {
    const winter = collection('Winter');
    const a = image('library/a', winter.id);
    const b = image('library/b', winter.id);
    expect(deleteLibraryImages(db, [a.id, 'nope', b.id]).map((i) => i.key)).toEqual([
      'library/a',
      'library/b',
    ]);
    expect(listLibrary(db)).toEqual([]);
    expect(deleteLibraryImage(db, a.id)).toBeNull();
  });

  it('moves and deletes more images at once than one query may bind on Workers', () => {
    const winter = collection('Winter');
    const travel = collection('Travel');
    const many = Array.from({ length: 150 }, (_, i) => image(`library/m${String(i)}`, winter.id));
    updateCollection(db, winter.id, { coverId: many[120]?.id ?? null });
    expect(
      moveLibraryImages(
        db,
        many.map((i) => i.id),
        travel.id,
      ),
    ).toBe(true);
    expect(getCollection(db, travel.id)?.count).toBe(150);
    expect(getCollection(db, winter.id)?.coverId).toBeNull();
    expect(
      deleteLibraryImages(
        db,
        many.map((i) => i.id),
      ),
    ).toHaveLength(150);
    expect(listLibrary(db)).toEqual([]);
  });
});

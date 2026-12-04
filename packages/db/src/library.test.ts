import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type Db } from './client';
import {
  addLibraryImage,
  deleteLibraryImage,
  libraryHasKey,
  listLibrary,
  updateLibraryImage,
} from './library';

let db: Db;
let close: () => void;
beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
});
afterEach(() => close());

describe('library', () => {
  it('keeps images in collections, in the order they were added', () => {
    const a = addLibraryImage(db, { key: 'library/a', collection: 'Winter', width: 10, height: 5 });
    addLibraryImage(db, {
      key: 'library/b',
      collection: 'Travel',
      width: 10,
      height: 5,
      alt: 'Sea',
    });
    addLibraryImage(db, { key: 'library/c', collection: 'Winter', width: 10, height: 5 });
    expect(listLibrary(db).map((i) => [i.collection, i.key])).toEqual([
      ['Travel', 'library/b'],
      ['Winter', 'library/a'],
      ['Winter', 'library/c'],
    ]);
    expect(libraryHasKey(db, 'library/a')).toBe(true);
    expect(libraryHasKey(db, 'library/zzz')).toBe(false);

    const moved = updateLibraryImage(db, a.id, { collection: 'Travel', focus: { x: 0.2, y: 0.8 } });
    expect(moved).toMatchObject({ collection: 'Travel', focus: { x: 0.2, y: 0.8 } });
    expect(updateLibraryImage(db, a.id, { focus: null, alt: 'Snow' })).not.toHaveProperty('focus');

    expect(deleteLibraryImage(db, a.id)?.key).toBe('library/a');
    expect(libraryHasKey(db, 'library/a')).toBe(false);
    expect(deleteLibraryImage(db, a.id)).toBeNull();
  });
});

// Tests for searching the library: the collection combobox and the library picker.
import type { LibraryCollection, LibraryImage } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { matchCollections } from './CollectionCombobox';
import { searchLibrary } from './LibraryPicker';

const collection = (id: string, name: string): LibraryCollection => ({
  id,
  name,
  position: 0,
  coverId: null,
  cover: null,
  count: 0,
});
const image = (id: string, collection: string, alt?: string): LibraryImage => ({
  id,
  key: `library/${id}`,
  collectionId: `c-${collection}`,
  collection,
  ...(alt ? { alt } : {}),
  width: 1,
  height: 1,
});

describe('the collection combobox', () => {
  it('offers the collections whose name holds what is typed, in order', () => {
    const all = [collection('w', 'Winter'), collection('t', 'Trips'), collection('e', 'Wine')];
    expect(matchCollections(all, ' wIN ').map((c) => c.id)).toEqual(['w', 'e']);
    expect(matchCollections(all, '')).toHaveLength(3);
    expect(matchCollections(all, 'zz')).toEqual([]);
  });
});

describe('the library picker', () => {
  it('searches across collection names and descriptions', () => {
    const all = [
      image('a', 'Winter', 'Snow on a street'),
      image('b', 'Trips', 'A harbour at dusk'),
      image('c', 'Snowy peaks'),
    ];
    expect(searchLibrary(all, 'snow').map((i) => i.id)).toEqual(['a', 'c']);
    expect(searchLibrary(all, 'HARBOUR').map((i) => i.id)).toEqual(['b']);
    expect(searchLibrary(all, '  ')).toHaveLength(3);
  });
});

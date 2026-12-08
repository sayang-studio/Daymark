// Tests for moveTo, the list reordering behind drag and drop.
import { describe, expect, it } from 'vitest';

import { moveTo } from './reorder';

describe('moveTo', () => {
  it('moves an item to a place, clamped', () => {
    expect(moveTo(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveTo(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a']);
    expect(moveTo(['a', 'b', 'c'], 'a', 9)).toEqual(['b', 'c', 'a']);
    expect(moveTo(['a', 'b'], 'x', 0)).toEqual(['a', 'b']);
  });
});

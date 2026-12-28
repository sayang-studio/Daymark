// A removed photograph comes back where it was, with what was added since still there.
import type { ImageInput } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { putBack } from './RemovedPhoto';

const photo = (key: string): ImageInput => ({ source: { kind: 'library', key } });

describe('putBack', () => {
  const sea = { ...photo('sea'), focus: { x: 0.2, y: 0.8 }, alt: 'The sea' };

  it('keeps its place and its details', () => {
    expect(putBack([photo('a'), photo('b')], sea, 1)).toEqual([photo('a'), sea, photo('b')]);
  });

  it('goes last in a list that got shorter', () => {
    expect(putBack([photo('a')], sea, 3)).toEqual([photo('a'), sea]);
    expect(putBack([], sea, 1)).toEqual([sea]);
  });
});

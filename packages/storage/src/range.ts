// Parts of a stored file, as a browser asks for them with `Range` and a store reads them.

/** From `start` to `end` (inclusive; to the end of the file without one), or the last `suffix` bytes. */
export type ByteRange = { start: number; end?: number } | { suffix: number };

/** The range's first and last byte in a file of `size` bytes, or `null` when it holds none of them. */
export function rangeWithin(range: ByteRange, size: number): { start: number; end: number } | null {
  const start = 'suffix' in range ? Math.max(0, size - range.suffix) : range.start;
  const end = 'suffix' in range ? size - 1 : Math.min(range.end ?? size - 1, size - 1);
  return start > end ? null : { start, end };
}

/** A part of a stored file: where it starts, and how large the whole file is. */
export type StoredPart = {
  /** `null` when the range lies outside the file. */
  body: Uint8Array<ArrayBuffer> | null;
  start: number;
  size: number;
};

export const outside = (size: number): StoredPart => ({ body: null, start: 0, size });

/** The part cut from a whole file, for a store that answered with all of it. */
export function partOf(whole: Uint8Array<ArrayBuffer>, range: ByteRange): StoredPart {
  const at = rangeWithin(range, whole.length);
  if (!at) return outside(whole.length);
  return { body: whole.slice(at.start, at.end + 1), start: at.start, size: whole.length };
}

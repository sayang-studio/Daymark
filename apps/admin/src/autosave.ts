// Telling a person's own save, whose answer was lost on the way back, from someone else's change:
// both make the server refuse the next save as stale (M23).
import type { DeckEvent, EventPatch } from '@daymark/core';

/** A save that went out on `version` and never got an answer. */
export type Unanswered = { version: number; patch: EventPatch };

/** Photographs without the ids the server gives them, which a patch doesn't carry. */
const bare = (images: readonly object[]) => images.map((image) => ({ ...image, id: undefined }));

/** The same value whatever the order of its keys; a missing key and `undefined` are one. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((key) => same(x[key], y[key]));
}

/**
 * Whether the newer moment on the server is one of the saves whose answer was lost: the very next
 * version, holding everything that save sent.
 */
export function savedUnheard(saved: DeckEvent, unanswered: readonly Unanswered[]): boolean {
  return unanswered.some(
    ({ version, patch }) =>
      saved.version === version + 1 &&
      Object.entries(patch).every(([key, sent]) => {
        if (key === 'version') return true;
        const kept = saved[key as keyof DeckEvent];
        if (sent === null) return kept === undefined;
        if (key === 'images') return same(bare(saved.images), bare(patch.images ?? []));
        if (key === 'memory') {
          const { memory } = saved;
          return (
            !!memory &&
            !!patch.memory &&
            memory.note === patch.memory.note &&
            same(bare(memory.images), bare(patch.memory.images))
          );
        }
        return same(kept, sent);
      }),
  );
}

// A photograph just removed, with a way back for a while: where it was, with its details (M57).
import type { ImageInput } from '@daymark/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { announce } from './ui';

/** Long enough to see what went and reach the button; it stays while someone is on it. */
export const UNDO_MS = 10_000;

/** A list with a photograph put back where it was, or at the end of one that got shorter. */
export const putBack = (
  images: readonly ImageInput[],
  image: ImageInput,
  at: number,
): ImageInput[] => [...images.slice(0, at), image, ...images.slice(at)];

/**
 * Keeps the last photograph removed. `images` is the list as it is now, so what was added meanwhile
 * stays when the photograph comes back.
 */
export function useRemovedPhoto({
  images,
  max,
  noun,
  onChange,
}: {
  images: readonly ImageInput[];
  max: number;
  /** What it is called, as in “Photograph removed”. */
  noun: string;
  onChange: (images: ImageInput[]) => void;
}): { remove: (at: number) => void; notice: ReactNode } {
  const [removed, setRemoved] = useState<{ image: ImageInput; at: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!removed) return;
    // The remove button went with its photograph; without this, a keyboard starts over at the top.
    button.current?.focus({ preventScroll: true });
    let timer = 0;
    const wait = (ms: number) => {
      timer = window.setTimeout(() => {
        const on = button.current;
        if (on?.matches(':focus-visible') || on?.parentElement?.matches(':hover')) wait(1000);
        else setRemoved(null);
      }, ms);
    };
    wait(UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [removed]);

  const remove = (at: number) => {
    const image = images[at];
    if (!image) return;
    onChange(images.filter((_, i) => i !== at));
    setRemoved({ image, at });
    announce(`${noun} removed`);
  };
  const full = images.length >= max;
  return {
    remove,
    notice: removed && !full && (
      <div className="removed-photo">
        <span>{noun} removed</span>
        <button
          ref={button}
          type="button"
          aria-label={`Undo: put the ${noun.toLowerCase()} back`}
          onClick={() => {
            onChange(putBack(images, removed.image, removed.at));
            setRemoved(null);
            announce(`${noun} put back`);
          }}
        >
          Undo
        </button>
      </div>
    ),
  };
}

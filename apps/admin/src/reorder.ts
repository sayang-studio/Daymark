// Reordering a list by drag or keyboard, and the hook that saves the new order.
import { useState, type DragEvent } from 'react';

/** `ids` with `id` moved to `to`, clamped to the list. */
export function moveTo(ids: readonly string[], id: string, to: number): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return [...ids];
  const next = ids.filter((x) => x !== id);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, id);
  return next;
}

/**
 * Drag and drop for a list, with Alt + arrow keys as the keyboard way. Dropping on an item puts
 * the dragged one in its place.
 */
export function useReorder(
  ids: readonly string[],
  onReorder: (ids: string[], moved: string) => void,
) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const itemProps = (id: string, enabled = true) =>
    enabled
      ? {
          draggable: true,
          'data-dragging': dragging === id,
          'data-over': over === id && dragging !== id,
          onDragStart: (e: DragEvent) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', id);
            setDragging(id);
          },
          onDragOver: (e: DragEvent) => {
            if (!dragging) return;
            e.preventDefault();
            // Safari leaves it at `none` over some targets (a row's button), and then never drops.
            e.dataTransfer.dropEffect = 'move';
            setOver(id);
          },
          onDragLeave: () => setOver((o) => (o === id ? null : o)),
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            if (dragging && dragging !== id)
              onReorder(moveTo(ids, dragging, ids.indexOf(id)), dragging);
            setDragging(null);
            setOver(null);
          },
          onDragEnd: () => {
            setDragging(null);
            setOver(null);
          },
        }
      : {};

  const move = (id: string, delta: number) => {
    const at = ids.indexOf(id);
    const to = at + delta;
    if (at < 0 || to < 0 || to >= ids.length) return;
    onReorder(moveTo(ids, id, to), id);
  };

  return { itemProps, move };
}

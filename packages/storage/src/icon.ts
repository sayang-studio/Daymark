// Home-screen icons for an installed deck (M19): its first photograph cut square around its focus
// point. sharp paints them on Node, the Images binding on Workers.

/** The square sizes a deck's icon comes in: Android's two and the iPhone's. */
export const ICON_SIZES = [180, 192, 512] as const;
export type IconSize = (typeof ICON_SIZES)[number];

/** Paints a square PNG of `size` from a photograph, cut around `focus` (0–1 from the top left). */
export type IconRenderer = (
  photo: Uint8Array,
  focus: { x: number; y: number },
  size: IconSize,
) => Promise<Uint8Array>;

/**
 * Where to cut a `width` × `height` photograph so a `size` square covers it around its focus
 * point: scale it to cover the square, then take the square centred on the focus, kept inside.
 */
export function squareCrop(
  width: number,
  height: number,
  focus: { x: number; y: number },
  size: number,
): { width: number; height: number; left: number; top: number } {
  const scale = Math.max(size / width, size / height);
  const w = Math.max(size, Math.round(width * scale));
  const h = Math.max(size, Math.round(height * scale));
  const clamp = (v: number, max: number) => Math.min(Math.max(0, Math.round(v)), max);
  return {
    width: w,
    height: h,
    left: clamp(focus.x * w - size / 2, w - size),
    top: clamp(focus.y * h - size / 2, h - size),
  };
}

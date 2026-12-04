/** The widths every upload is stored at, as WebP; a smaller original is never enlarged. */
export const WIDTHS = [640, 1280, 2048] as const;
export type Width = (typeof WIDTHS)[number];

/** Uploads larger than this are refused before they are decoded. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export class ImageError extends Error {}

export type PreparedImage = {
  width: number;
  height: number;
  variants: { width: Width; body: Uint8Array }[];
};

/** The key of one stored size of an image. */
export const variantKey = (key: string, width: Width) => `${key}/${String(width)}.webp`;

/** The stored width closest above `wanted`, or the largest. */
export function pickWidth(wanted: number): Width {
  return WIDTHS.find((w) => w >= wanted) ?? WIDTHS[WIDTHS.length - 1] ?? 2048;
}

/** Turns an uploaded file into the stored sizes; throws `ImageError` for one it can't read. */
export type ImagePreparer = (input: Uint8Array) => Promise<PreparedImage>;

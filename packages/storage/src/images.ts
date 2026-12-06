/** The widths every upload is stored at, as WebP; a smaller original is never enlarged. */
export const WIDTHS = [640, 1280, 2048] as const;
export type Width = (typeof WIDTHS)[number];

/** Uploads larger than this are refused before they are decoded. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export class ImageError extends Error {}

/** Whether bytes are a HEIC or HEIF still (an ISO media file with an image brand). */
export function looksLikeHeic(input: Uint8Array): boolean {
  if (input.byteLength < 12) return false;
  const text = new TextDecoder('latin1').decode(input.subarray(4, 12));
  return /^ftyp(heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/.test(text);
}

/** What an upload that can't be read is told; a HEIC still gets its own words (M6). */
export function unreadable(input: Uint8Array): ImageError {
  return new ImageError(
    looksLikeHeic(input)
      ? 'This iPhone photo is in HEIC, which Daymark can’t read. Share it as JPEG, or set the iPhone’s Settings › Camera › Formats to Most Compatible.'
      : 'This file isn’t an image Daymark can read (use JPEG, PNG, WebP or AVIF)',
  );
}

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

import sharp from 'sharp';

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

/**
 * Turns an uploaded file into the stored sizes: turned upright, metadata (such as where a
 * photo was taken) dropped, and encoded as WebP. Throws `ImageError` for a file that isn't an
 * image sharp can read.
 */
export async function prepareImage(input: Uint8Array): Promise<PreparedImage> {
  if (input.byteLength > MAX_UPLOAD_BYTES) throw new ImageError('The file is larger than 20 MB');
  // Decoding a huge image costs memory; 64 megapixels covers any camera.
  const open = () => sharp(input, { limitInputPixels: 64_000_000, failOn: 'error' });
  let width: number;
  let height: number;
  try {
    const meta = await open().metadata();
    ({ width, height } = meta.autoOrient);
    await open().stats();
  } catch {
    throw new ImageError('This file isn’t an image Daymark can read (use JPEG, PNG, WebP or AVIF)');
  }
  const variants = await Promise.all(
    WIDTHS.map(async (w) => ({
      width: w,
      body: new Uint8Array(
        await open()
          .rotate()
          .resize({ width: w, withoutEnlargement: true })
          .webp({ quality: 80 })
          .toBuffer(),
      ),
    })),
  );
  return { width, height, variants };
}

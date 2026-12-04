// Resizing on Node with sharp. Kept apart from the rest of the package, so a bundle for a
// runtime without native modules (Cloudflare Workers) never loads it.
import sharp from 'sharp';

import { ImageError, MAX_UPLOAD_BYTES, WIDTHS, type PreparedImage } from './images';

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

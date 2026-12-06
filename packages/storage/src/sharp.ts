// Resizing on Node with sharp. Kept apart from the rest of the package, so a bundle for a
// runtime without native modules (Cloudflare Workers) never loads it.
import sharp from 'sharp';

import {
  CARD_HEIGHT,
  CARD_WIDTH,
  cardSvg,
  coverCrop,
  layoutCard,
  type CardRenderer,
  type FaceLoader,
} from './card';
import { squareCrop, type IconRenderer } from './icon';
import { ImageError, MAX_UPLOAD_BYTES, WIDTHS, type PreparedImage } from './images';
import { focusCrop, type PhotoCutter } from './print';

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

/**
 * Paints preview cards with sharp: the photograph cut around its focus point, then the card's
 * scrim and words (as outlines, so no system fonts are needed) laid over it, as a JPEG.
 */
export function sharpCardRenderer(faces: FaceLoader): CardRenderer {
  return async (spec, photo) => {
    const { layout, faces: loaded } = await layoutCard(spec, faces);
    const overlay = Buffer.from(cardSvg(layout, loaded));
    let base: ReturnType<typeof sharp> | null = null;
    if (layout.background === 'photo' && photo && spec.kind === 'moment' && spec.focus) {
      try {
        const open = () => sharp(photo, { limitInputPixels: 64_000_000, failOn: 'error' });
        const meta = await open().metadata();
        const { width, height } = meta.autoOrient;
        const crop = coverCrop(width, height, spec.focus);
        const cut = await open()
          .rotate()
          .resize(crop.width, crop.height)
          .extract({ left: crop.left, top: crop.top, width: CARD_WIDTH, height: CARD_HEIGHT })
          .toBuffer();
        base = sharp(cut).composite([{ input: overlay }]);
      } catch {
        base = null;
      }
    }
    if (!base) {
      // No photograph, or one sharp can't read: the theme's gradient instead.
      const glow =
        layout.background === 'photo' ? { ...layout, background: 'glow' as const } : layout;
      base = sharp(Buffer.from(cardSvg(glow, loaded)));
    }
    return new Uint8Array(
      await base
        .flatten({ background: layout.theme.ink })
        .jpeg({ quality: 82, mozjpeg: true })
        .toBuffer(),
    );
  };
}

/** Paints a deck's home-screen icon with sharp: the photograph cut square around its focus point. */
export const sharpIconRenderer: IconRenderer = async (photo, focus, size) => {
  const open = () => sharp(photo, { limitInputPixels: 64_000_000, failOn: 'error' });
  const { width, height } = (await open().metadata()).autoOrient;
  const crop = squareCrop(width, height, focus, size);
  return new Uint8Array(
    await open()
      .rotate()
      .resize(crop.width, crop.height)
      .extract({ left: crop.left, top: crop.top, width: size, height: size })
      .flatten({ background: '#2e1f24' })
      .png()
      .toBuffer(),
  );
};

/** Cuts a photograph for a print (M37) with sharp: around its focus point, as a JPEG. */
export const sharpPhotoCutter: PhotoCutter = async (photo, focus, width, height) => {
  const open = () => sharp(photo, { limitInputPixels: 64_000_000, failOn: 'error' });
  const meta = (await open().metadata()).autoOrient;
  const crop = focusCrop(meta.width, meta.height, focus, width, height);
  return new Uint8Array(
    await open()
      .rotate()
      .resize(crop.width, crop.height)
      .extract({ left: crop.left, top: crop.top, width, height })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer(),
  );
};

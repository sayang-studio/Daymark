// Resizing on Cloudflare Workers, where sharp can't run: the Images binding makes the same
// WebP sizes sharp makes on Node.
import { ImageError, MAX_UPLOAD_BYTES, WIDTHS, type ImagePreparer } from '@daymark/storage';

type Transformer = {
  transform(options: { width?: number; fit?: 'scale-down' }): Transformer;
  output(options: { format: 'image/webp'; quality?: number }): Promise<{ response(): Response }>;
};

/** The part of the Images binding Daymark uses. */
export type ImagesBinding = {
  info(
    stream: ReadableStream<Uint8Array>,
  ): Promise<{ format: string; fileSize?: number; width?: number; height?: number }>;
  input(stream: ReadableStream<Uint8Array>): Transformer;
};

const READABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']);
const stream = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>]).stream();

export function imagesPreparer(images: ImagesBinding): ImagePreparer {
  return async (input) => {
    if (input.byteLength > MAX_UPLOAD_BYTES) {
      throw new ImageError('The file is larger than 20 MB');
    }
    const info = await images.info(stream(input)).catch(() => null);
    if (!info || !READABLE.has(info.format) || !info.width || !info.height) {
      throw new ImageError(
        'This file isn’t an image Daymark can read (use JPEG, PNG, WebP or AVIF)',
      );
    }
    if (info.width * info.height > 64_000_000) {
      throw new ImageError('This image has too many pixels');
    }
    const variants = await Promise.all(
      WIDTHS.map(async (width) => {
        const out = await images
          .input(stream(input))
          .transform({ width, fit: 'scale-down' })
          .output({ format: 'image/webp', quality: 80 });
        return { width, body: new Uint8Array(await out.response().arrayBuffer()) };
      }),
    );
    return { width: info.width, height: info.height, variants };
  };
}

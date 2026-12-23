// Images on Cloudflare Workers, where sharp can't run: the Images binding makes the same WebP
// sizes sharp makes on Node, and paints the preview cards (M15) and decks' home-screen icons (M19).
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  ImageError,
  MAX_UPLOAD_BYTES,
  WIDTHS,
  cardBackdrop,
  fontFile,
  layoutCard,
  type CardRenderer,
  type FaceLoader,
  type IconRenderer,
  type ImagePreparer,
  type PhotoCutter,
  textParts,
  unreadable,
} from '@daymark/storage';

type Transformer = {
  transform(options: {
    width?: number;
    height?: number;
    fit?: 'scale-down' | 'cover';
    gravity?: { x: number; y: number };
  }): Transformer;
  draw(
    overlay: Transformer,
    options: { top?: number; left?: number; opacity?: number },
  ): Transformer;
  output(options: {
    format: 'image/webp' | 'image/jpeg' | 'image/png';
    quality?: number;
  }): Promise<{ response(): Response }>;
};

/** The part of the Images binding Daymark uses. */
export type ImagesBinding = {
  info(
    stream: ReadableStream<Uint8Array>,
  ): Promise<{ format: string; fileSize?: number; width?: number; height?: number }>;
  input(stream: ReadableStream<Uint8Array>): Transformer;
  /** A line of text as a picture to draw, in a font fetched from `font.url`. */
  text(
    content: string,
    options: { font: { url: string }; color: string; size: number },
  ): Transformer;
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
      throw unreadable(input);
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

/**
 * Paints preview cards with the Images binding: the photograph cut around its focus point, the
 * backdrop (scrim or gradient, as a PNG), then each line of text in its theme's font, which the
 * binding fetches from `fontUrl`. Lines are placed where `layoutCard` measured them; the binding
 * sets no letter-spacing, so the spaced-out labels draw a little tighter than on Node.
 */
export function imagesCardRenderer(
  images: ImagesBinding,
  faces: FaceLoader,
  fontUrl: (file: string) => string,
): CardRenderer {
  return async (spec, photo) => {
    const { layout, faces: loaded } = await layoutCard(spec, faces);
    const paint = async (withPhoto: boolean) => {
      const backdrop = await cardBackdrop(
        !withPhoto && layout.background === 'photo' ? { ...layout, background: 'glow' } : layout,
      );
      let t =
        withPhoto && photo && spec.kind === 'moment' && spec.focus
          ? images
              .input(stream(photo))
              .transform({
                width: CARD_WIDTH,
                height: CARD_HEIGHT,
                fit: 'cover',
                gravity: spec.focus,
              })
              .draw(images.input(stream(backdrop)), { top: 0, left: 0 })
          : images.input(stream(backdrop));
      for (const run of layout.runs) {
        const face = loaded.get(fontFile(run.face, 'latin')) ?? [];
        // One font file at a time: “Łódź” is four parts of two files.
        for (const { text, file, x } of textParts(face, run.text, { size: run.size }, run.x)) {
          // The binding places words by the top of their box: the font's ascender above the baseline.
          const ascent = (file.ascender / file.unitsPerEm) * run.size;
          t = t.draw(
            images.text(text, {
              font: { url: fontUrl(file.name ?? fontFile(run.face, 'latin')) },
              color: run.color,
              size: run.size,
            }),
            { top: Math.round(run.y - ascent), left: Math.round(x), opacity: run.opacity },
          );
        }
      }
      const out = await t.output({ format: 'image/jpeg', quality: 82 });
      return new Uint8Array(await out.response().arrayBuffer());
    };
    if (layout.background !== 'photo' || !photo) return paint(false);
    // A photograph the binding can't read gets the theme's gradient instead.
    return paint(true).catch(() => paint(false));
  };
}

/** A deck's home-screen icon from the Images binding: the photograph cut square at its focus. */
export function imagesIconRenderer(images: ImagesBinding): IconRenderer {
  return async (photo, focus, size) => {
    const out = await images
      .input(stream(photo))
      .transform({ width: size, height: size, fit: 'cover', gravity: focus })
      .output({ format: 'image/png' });
    return new Uint8Array(await out.response().arrayBuffer());
  };
}

/** Cuts a photograph for a printed poster (M37) with the Images binding, as a JPEG. */
export function imagesPhotoCutter(images: ImagesBinding): PhotoCutter {
  return async (photo, focus, width, height) => {
    const out = await images
      .input(stream(photo))
      .transform({ width, height, fit: 'cover', gravity: focus })
      .output({ format: 'image/jpeg', quality: 85 });
    return new Uint8Array(await out.response().arrayBuffer());
  };
}

import { ImageError } from '@daymark/storage';
import { describe, expect, it } from 'vitest';

import { imagesPreparer, type ImagesBinding } from './cf-images';

function binding(info: { format: string; width?: number; height?: number }): {
  images: ImagesBinding;
  widths: number[];
} {
  const widths: number[] = [];
  const images: ImagesBinding = {
    info: () => Promise.resolve(info),
    input: () => {
      let width = 0;
      const t = {
        transform(options: { width?: number }) {
          width = options.width ?? 0;
          widths.push(width);
          return t;
        },
        output: () =>
          Promise.resolve({ response: () => new Response(new Uint8Array([width % 256])) }),
      };
      return t;
    },
  };
  return { images, widths };
}

describe('imagesPreparer', () => {
  it('makes the three stored sizes as WebP and reports the original size', async () => {
    const { images, widths } = binding({ format: 'image/jpeg', width: 4000, height: 3000 });
    const prepared = await imagesPreparer(images)(new Uint8Array([1, 2, 3]));
    expect(widths).toEqual([640, 1280, 2048]);
    expect(prepared).toMatchObject({ width: 4000, height: 3000 });
    expect(prepared.variants.map((v) => v.width)).toEqual([640, 1280, 2048]);
  });

  it('refuses what isn’t a photograph, and huge ones', async () => {
    const svg = binding({ format: 'image/svg+xml' }).images;
    await expect(imagesPreparer(svg)(new Uint8Array([1]))).rejects.toBeInstanceOf(ImageError);
    const huge = binding({ format: 'image/png', width: 20_000, height: 20_000 }).images;
    await expect(imagesPreparer(huge)(new Uint8Array([1]))).rejects.toThrow(/pixels/);
    const broken: ImagesBinding = { ...svg, info: () => Promise.reject(new Error('bad')) };
    await expect(imagesPreparer(broken)(new Uint8Array([1]))).rejects.toBeInstanceOf(ImageError);
  });
});

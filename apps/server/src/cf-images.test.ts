// Tests for the Cloudflare Images binding: resizing, cards and icons.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { DEFAULT_THEME, THEMES } from '@daymark/core';
import { ImageError, woffFaces, type CardSpec } from '@daymark/storage';
import { describe, expect, it } from 'vitest';

import {
  imagesCardRenderer,
  imagesIconRenderer,
  imagesPreparer,
  type ImagesBinding,
} from './cf-images';

function binding(info: { format: string; width?: number; height?: number }): {
  images: ImagesBinding;
  widths: number[];
} {
  const widths: number[] = [];
  const images: ImagesBinding = {
    info: () => Promise.resolve(info),
    input: () => {
      let width = 0;
      const t: ReturnType<ImagesBinding['input']> = {
        transform(options: { width?: number }) {
          width = options.width ?? 0;
          widths.push(width);
          return t;
        },
        draw: () => t,
        output: () =>
          Promise.resolve({ response: () => new Response(new Uint8Array([width % 256])) }),
      };
      return t;
    },
    text: () => images.input(new Blob([]).stream()),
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

describe('imagesCardRenderer', () => {
  const require = createRequire(import.meta.url);
  const faces = woffFaces(async (file) => {
    const id = /^(.*?)-(?:latin|greek|cyrillic|vietnamese)/.exec(file)?.[1] ?? '';
    const dir = join(dirname(require.resolve(`@fontsource/${id}/package.json`)), 'files');
    return new Uint8Array(await readFile(join(dir, file)));
  });
  const fontUrl = (file: string) => `https://daymark.example/fonts/${file}2`;

  /** A binding that writes down what it was asked to do. */
  function painter(failPhoto = false) {
    const ops: string[] = [];
    const chain = (name: string): ReturnType<ImagesBinding['input']> => {
      const t: ReturnType<ImagesBinding['input']> = {
        transform: (o) => {
          ops.push(`${name}.transform ${JSON.stringify(o)}`);
          return t;
        },
        draw: (_overlay, o) => {
          ops.push(`${name}.draw ${JSON.stringify(o)}`);
          return t;
        },
        output: (o) => {
          ops.push(`${name}.output ${o.format}`);
          if (failPhoto && name === 'input0') return Promise.reject(new Error('unreadable'));
          return Promise.resolve({ response: () => new Response(new Uint8Array([7])) });
        },
      };
      return t;
    };
    let inputs = 0;
    const images: ImagesBinding = {
      info: () => Promise.resolve({ format: 'image/png' }),
      input: () => chain(`input${String(inputs++)}`),
      text: (content, o) => {
        ops.push(`text ${content} ${o.font.url} ${String(o.size)}`);
        return chain('text');
      },
    };
    return { images, ops };
  }
  const classic = THEMES[0];
  const spec: CardSpec = {
    kind: 'moment',
    label: 'Winter',
    title: 'Fado night',
    when: 'In 42 days',
    date: '14 March 2027',
    theme: {
      ...(classic?.tokens ?? DEFAULT_THEME),
      glow: classic?.glow ?? ['#000', '#000', '#000'],
    },
    focus: { x: 0.2, y: 0.8 },
  };

  it('cuts the photograph at its focus, lays the backdrop on it and draws each line', async () => {
    const { images, ops } = painter();
    const card = await imagesCardRenderer(images, faces, fontUrl)(spec, new Uint8Array([1]));
    expect([...card]).toEqual([7]);
    expect(ops[0]).toBe(
      'input0.transform {"width":1200,"height":630,"fit":"cover","gravity":{"x":0.2,"y":0.8}}',
    );
    expect(ops[1]).toBe('input0.draw {"top":0,"left":0}');
    expect(ops).toContain(
      'text Fado night https://daymark.example/fonts/cormorant-garamond-latin-500-italic.woff2 88',
    );
    expect(ops).toContain(
      'text WINTER https://daymark.example/fonts/jost-latin-500-normal.woff2 22',
    );
    expect(ops.at(-1)).toBe('input0.output image/jpeg');
  });

  it('draws a name from the files that hold its letters, and leaves out an emoji', async () => {
    const { images, ops } = painter();
    const title = 'Łódź і Київ 🎉';
    await imagesCardRenderer(images, faces, fontUrl)({ ...spec, title, focus: null }, null);
    const drawn = ops.filter((op) => op.startsWith('text ') && op.includes('cormorant'));
    const parts = drawn.map((op) => /^text (.*) https:\S*fonts\/(\S+) /.exec(op)?.slice(1));
    expect(parts).toContainEqual(['Ł', 'cormorant-garamond-latin-ext-500-italic.woff2']);
    expect(parts).toContainEqual(['і', 'cormorant-garamond-cyrillic-500-italic.woff2']);
    expect(parts).toContainEqual(['Київ', 'cormorant-garamond-cyrillic-500-italic.woff2']);
    expect(ops.join()).not.toContain('🎉');
  });

  it('paints the gradient when there is no photograph or the binding can’t read it', async () => {
    const none = painter();
    await imagesCardRenderer(none.images, faces, fontUrl)({ ...spec, focus: null }, null);
    expect(none.ops.some((op) => op.includes('fit'))).toBe(false);
    const broken = painter(true);
    await imagesCardRenderer(broken.images, faces, fontUrl)(spec, new Uint8Array([1]));
    expect(broken.ops.at(-1)).toBe('input2.output image/jpeg');
  });
});

describe('imagesIconRenderer', () => {
  it('asks the binding for a PNG square cut at the focus point', async () => {
    const calls: unknown[] = [];
    const t: ReturnType<ImagesBinding['input']> = {
      transform(options) {
        calls.push(options);
        return t;
      },
      draw: () => t,
      output(options) {
        calls.push(options);
        return Promise.resolve({ response: () => new Response(new Uint8Array([7])) });
      },
    };
    const images: ImagesBinding = {
      info: () => Promise.resolve({ format: 'image/webp' }),
      input: () => t,
      text: () => t,
    };
    const icon = await imagesIconRenderer(images)(new Uint8Array([1]), { x: 0.2, y: 0.8 }, 512);
    expect([...icon]).toEqual([7]);
    expect(calls).toEqual([
      { width: 512, height: 512, fit: 'cover', gravity: { x: 0.2, y: 0.8 } },
      { format: 'image/png' },
    ]);
  });
});

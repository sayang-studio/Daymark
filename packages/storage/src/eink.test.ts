// Tests for e-ink pictures.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { woffFaces } from './card';
import { einkPng, pathEdges, rasterise } from './eink';

// The server has every font a theme may use.
const require = createRequire(new URL('../../../apps/server/package.json', import.meta.url));
const read = async (file: string) => {
  const id = /^(.*?)-(?:latin|greek|cyrillic|vietnamese)/.exec(file)?.[1] ?? '';
  try {
    const dir = join(dirname(require.resolve(`@fontsource/${id}/package.json`)), 'files');
    return new Uint8Array(await readFile(join(dir, file)));
  } catch {
    return null;
  }
};
const faces = woffFaces(read);
const spec = {
  label: 'Summer in Lisbon',
  title: 'Fado night',
  big: '42',
  unit: 'days',
  line: '14 March 2027',
};

describe('rasterise', () => {
  it('fills a square fully inside and leaves the outside white', () => {
    const cover = rasterise(pathEdges('M2 2L6 2L6 6L2 6Z'), 8, 8);
    expect(cover[3 * 8 + 3]).toBeCloseTo(1);
    expect(cover[0]).toBe(0);
    expect(cover[7 * 8 + 7]).toBe(0);
  });

  it('covers half a pixel on a half-pixel edge, and fills a curve', () => {
    const half = rasterise(pathEdges('M0 0L2.5 0L2.5 4L0 4Z'), 4, 4);
    expect(half[4 + 2]).toBeCloseTo(0.5);
    const curve = rasterise(pathEdges('M0 8Q4 -8 8 8Z'), 8, 8);
    expect(curve[6 * 8 + 4]).toBeCloseTo(1);
    expect(curve[0]).toBe(0);
  });

  it('leaves a hole where a contour winds back (non-zero rule)', () => {
    const ring = rasterise(pathEdges('M0 0L8 0L8 8L0 8ZM2 2L2 6L6 6L6 2Z'), 8, 8);
    expect(ring[4 * 8 + 4]).toBe(0);
    expect(ring[1 * 8 + 1]).toBeCloseTo(1);
  });
});

describe('einkPng', () => {
  it('paints a greyscale PNG of the size asked, with ink on white', async () => {
    const png = await einkPng(faces, spec, 800, 480);
    expect(await sharp(png).metadata()).toMatchObject({ width: 800, height: 480, channels: 1 });
    const data = await sharp(png).extractChannel(0).raw().toBuffer();
    expect(data[0]).toBe(255);
    const dark = data.filter((v) => v < 128).length;
    expect(dark / data.length).toBeGreaterThan(0.03);
    expect(dark / data.length).toBeLessThan(0.5);
  });

  it('draws the title and the deck’s name in another alphabet', async () => {
    const plain = await einkPng(faces, { ...spec, title: '', label: '' }, 400, 300);
    for (const words of [
      { title: 'Αθήνα', label: '' },
      { title: '', label: 'Київ' },
    ]) {
      const picture = await einkPng(faces, { ...spec, ...words }, 400, 300);
      expect(Buffer.from(picture).equals(Buffer.from(plain))).toBe(false);
    }
  });

  it('fits a tall frame and long words', async () => {
    const png = await einkPng(
      faces,
      { ...spec, title: 'A very long name for a moment that cannot fit on one line', big: '1234' },
      300,
      400,
    );
    const { info } = await sharp(png)
      .metadata()
      .then((m) => ({ info: m }));
    expect(info).toMatchObject({ width: 300, height: 400 });
  });
});

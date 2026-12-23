// Tests for printing: colours, crops and short addresses.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { woffFaces } from './card';
import { jpegInfo, pdfDocument, rgb } from './pdf';
import {
  focusCrop,
  layoutPrint,
  pageSvg,
  posterPhotoBox,
  printColours,
  shortUrl,
  type PrintMoment,
  type PrintTheme,
} from './print';
import { sharpPhotoCutter } from './sharp';

// The server has every font a theme may use.
const require = createRequire(new URL('../../../apps/server/package.json', import.meta.url));
const faces = woffFaces(async (file) => {
  const id = /^(.*?)-(?:latin|greek|cyrillic|vietnamese)/.exec(file)?.[1] ?? '';
  try {
    const dir = join(dirname(require.resolve(`@fontsource/${id}/package.json`)), 'files');
    return new Uint8Array(await readFile(join(dir, file)));
  } catch {
    return null;
  }
});

const classic: PrintTheme = {
  ink: '#2e1f24',
  accent: '#d8a657',
  display: 'cormorant-garamond',
  body: 'jost',
  headline: 'serif-italic',
  glow: ['#7a4a5c', '#c97b92', '#f0c896'],
};

const moment: PrintMoment = {
  label: 'Summer in Lisbon',
  title: 'Fado night in Alfama',
  date: 'Sunday 14 March 2027 · 21:00',
  days: '98 days to go, as of 6 December 2026',
  theme: classic,
  url: 'https://daymark.example/d/lisbon/m1',
  covered: false,
};

const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

describe('printColours', () => {
  it('draws a pale accent in the ink, so it shows on paper', () => {
    expect(printColours(classic).accent).toBe('#d8a657');
    expect(printColours({ ink: '#161616', accent: '#e8e6e1' }).accent).toBe('#161616');
  });

  it('keeps lighter words at 4.5:1 on white', () => {
    const [r, g, b] = rgb(printColours(classic).soft);
    expect(Math.max(r, g, b)).toBeLessThan(0.5);
  });
});

describe('focusCrop', () => {
  it('covers the box around the focus point, kept inside the photograph', () => {
    expect(focusCrop(2000, 1000, { x: 0.9, y: 0.5 }, 500, 500)).toEqual({
      width: 1000,
      height: 500,
      left: 500,
      top: 0,
    });
    expect(focusCrop(1000, 2000, { x: 0.5, y: 0.1 }, 400, 200)).toMatchObject({ top: 0 });
  });
});

describe('shortUrl', () => {
  it('reads without its scheme', () => {
    expect(shortUrl('https://daymark.example/d/lisbon/')).toBe('daymark.example/d/lisbon');
  });
});

describe('layoutPrint', () => {
  it('lays a poster out on A4 and A3, the photograph in its box', async () => {
    const photo = new Uint8Array(
      await sharp({ create: { width: 64, height: 58, channels: 3, background: '#336699' } })
        .jpeg()
        .toBuffer(),
    );
    const [a4] = await layoutPrint({ kind: 'poster', size: 'a4', moment, photo }, faces);
    expect(a4).toMatchObject({ width: 595.28, height: 841.89 });
    expect(a4?.items.find((i) => i.kind === 'image')).toMatchObject(posterPhotoBox('a4'));
    const [a3] = await layoutPrint({ kind: 'poster', size: 'a3', moment, photo }, faces);
    expect(a3).toMatchObject({ width: 841.89, height: 1190.55 });
  });

  it('prints a covered moment without its photograph', async () => {
    const photo = new Uint8Array([0xff, 0xd8]);
    const pages = await layoutPrint(
      {
        kind: 'poster',
        size: 'a4',
        moment: { ...moment, title: 'A surprise', covered: true },
        photo,
      },
      faces,
    );
    expect(pages[0]?.items.some((i) => i.kind === 'image')).toBe(false);
    expect(pages[0]?.items.some((i) => i.kind === 'gradient')).toBe(true);
  });

  it('prints a deck in another alphabet, and a page for words it can’t draw', async () => {
    const drawn = async (words: Partial<PrintMoment>) => {
      const [page] = await layoutPrint(
        { kind: 'poster', size: 'a4', moment: { ...moment, ...words }, photo: null },
        faces,
      );
      return page ? { svg: pageSvg(page), page } : null;
    };
    const without = await drawn({ title: '', label: '' });
    const title = await drawn({ title: 'Αθήνα', label: '' });
    const label = await drawn({ title: '', label: 'Київ' });
    for (const p of [title, label])
      expect(p?.svg.length).toBeGreaterThan((without?.svg.length ?? 0) + 500);
    const undrawn = await drawn({ title: '夏祭り', label: '🎉' });
    const pdf = latin1(await pdfDocument(undrawn ? [undrawn.page] : [], 'Trip'));
    expect(pdf).toContain('%PDF');
  });

  it('puts eight place cards on a sheet, with lines to cut along', async () => {
    const [page] = await layoutPrint({ kind: 'cards', size: 'a4', moment }, faces);
    expect(page?.items.filter((i) => i.kind === 'stroke' && i.dash)).toHaveLength(4);
  });

  it('puts 24 advent doors on a page, and the rest on the next', async () => {
    const doors = Array.from({ length: 25 }, (_, i) => ({
      day: String(i + 1),
      url: `https://daymark.example/d/advent/m${String(i)}`,
    }));
    const pages = await layoutPrint(
      { kind: 'advent', size: 'a4', label: 'Advent 2026', theme: classic, doors },
      faces,
    );
    expect(pages).toHaveLength(2);
    const outlines = (n: number) =>
      pages[n]?.items.filter((i) => i.kind === 'stroke' && !i.dash).length;
    expect(outlines(0)).toBe(24);
    expect(outlines(1)).toBe(1);
  });
});

describe('pdfDocument', () => {
  it('writes a PDF whose table points at every object', async () => {
    const cut = await sharpPhotoCutter(
      new Uint8Array(
        await sharp({ create: { width: 300, height: 200, channels: 3, background: '#a05030' } })
          .webp()
          .toBuffer(),
      ),
      { x: 0.5, y: 0.5 },
      120,
      90,
    );
    expect(jpegInfo(cut)).toEqual({ width: 120, height: 90, components: 3 });
    const pages = await layoutPrint({ kind: 'poster', size: 'a4', moment, photo: cut }, faces);
    const pdf = await pdfDocument(pages, 'Fado night · poster');
    const text = latin1(pdf);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    const start = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(text.slice(start, start + 4)).toBe('xref');
    const offsets = [...text.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) =>
      Number(m[1]),
    );
    offsets.forEach((o, i) =>
      expect(text.slice(o).startsWith(`${String(i + 1)} 0 obj`)).toBe(true),
    );
    expect(text).toContain('/Subtype /Image');
    expect(text).toContain('/DCTDecode');
    // Non-ASCII titles are written as UTF-16.
    expect(text).toContain('/Title <FEFF');
    // Words are outlines: no font in the file, and none of the title as text.
    expect(text).not.toContain('/Font');
    expect(text).not.toContain('Fado night in Alfama');
  });

  it('draws the preview as SVG on white paper', async () => {
    const [page] = await layoutPrint({ kind: 'cards', size: 'a4', moment }, faces);
    const svg = pageSvg(page ?? { width: 1, height: 1, items: [] });
    expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 595.28 841.89"/);
    expect(svg).toContain('stroke-dasharray');
  });
});

describe('pdfDocument gradients', () => {
  it('stretches stops to cover the box, even with only one', async () => {
    const pdf = await pdfDocument(
      [
        {
          width: 100,
          height: 100,
          items: [
            {
              kind: 'gradient',
              x: 0,
              y: 0,
              w: 100,
              h: 100,
              from: { x: 0, y: 0 },
              to: { x: 0, y: 1 },
              stops: [{ at: 0.4, color: '#336699' }],
            },
          ],
        },
      ],
      'One stop',
    );
    expect(latin1(pdf)).toContain('/C0 [0.2 0.4 0.6] /C1 [0.2 0.4 0.6]');
  });
});

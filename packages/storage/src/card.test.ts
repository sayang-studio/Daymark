// Tests for share cards.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { THEMES } from '@daymark/core';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { cardBackdrop } from './backdrop';
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  cardSvg,
  coverCrop,
  layoutCard,
  nearestFace,
  woffFaces,
  type CardSpec,
} from './card';
import { FontError, fitText, measureText, readWoff, textParts, textPath, type Face } from './font';
import { sharpCardRenderer } from './sharp';

// The server has every font a theme may use.
const require = createRequire(new URL('../../../apps/server/package.json', import.meta.url));
const fontsOf = (id: string) =>
  join(dirname(require.resolve(`@fontsource/${id}/package.json`)), 'files');
const read = async (file: string) => {
  const id = /^(.*?)-(?:latin|greek|cyrillic|vietnamese)/.exec(file)?.[1] ?? '';
  try {
    return new Uint8Array(await readFile(join(fontsOf(id), file)));
  } catch {
    return null;
  }
};
const faces = woffFaces(read);
const classic = THEMES[0];
if (!classic) throw new Error('No themes');

const moment = (patch: Partial<Extract<CardSpec, { kind: 'moment' }>> = {}): CardSpec => ({
  kind: 'moment',
  label: 'Summer in Lisbon',
  title: 'Fado night',
  when: 'In 42 days',
  date: '14 March 2027',
  theme: { ...classic.tokens, glow: classic.glow },
  focus: null,
  ...patch,
});

describe('fonts', () => {
  it('reads a WOFF and sets text as outlines', async () => {
    const bytes = await read('jost-latin-400-normal.woff');
    if (!bytes) throw new Error('Jost is missing');
    const font = await readWoff(bytes);
    expect(font.unitsPerEm).toBeGreaterThan(0);
    const a = font.glyphFor('A'.codePointAt(0) ?? 0);
    expect(a).toBeGreaterThan(0);
    expect(font.contours(a ?? 0).length).toBeGreaterThan(0);
    // Wider text measures wider, and tracking adds space between characters.
    const face = [font];
    expect(measureText(face, 'WWW', { size: 40 })).toBeGreaterThan(
      measureText(face, 'iii', { size: 40 }),
    );
    expect(measureText(face, 'ab', { size: 40, tracking: 0.5 })).toBeCloseTo(
      measureText(face, 'ab', { size: 40 }) + 20,
    );
    const d = textPath(face, 'Hi', { size: 40 }, 10, 50);
    expect(d).toMatch(/^M[\d.]+ [\d.]+/);
    expect(d.endsWith('Z')).toBe(true);
    expect(textPath(face, ' ', { size: 40 }, 0, 0)).toBe('');
  });

  it('finds a character in the Latin Extended file when the Latin one lacks it', async () => {
    const face = await faces({ font: 'jost', weight: 400, style: 'normal' });
    expect(face).toHaveLength(2);
    expect(face[0]?.glyphFor('Ł'.codePointAt(0) ?? 0)).toBeNull();
    expect(textPath(face, 'Ł', { size: 40 }, 0, 40)).not.toBe('');
  });

  it('fails, and tries again next time, when a face’s Latin file is missing', async () => {
    let missing = true;
    const flaky = woffFaces((file) => (missing ? Promise.resolve(null) : read(file)));
    const key = { font: 'jost', weight: 400, style: 'normal' } as const;
    await expect(flaky(key)).rejects.toThrow(FontError);
    missing = false;
    expect(await flaky(key)).toHaveLength(2);
  });

  it('reads the files for other alphabets when the words need them', async () => {
    const jost = { font: 'jost', weight: 400, style: 'normal' } as const;
    const drawn = (face: Face, text: string) => textPath(face, text, { size: 40 }, 0, 40);
    // Jost has Cyrillic itself; Greek comes from Inter.
    expect(await faces(jost, 'Lisbon')).toHaveLength(2);
    const both = await faces(jost, 'Київ, Αθήνα, Đà Nẵng');
    expect(both.map((f) => f.name)).toEqual(
      expect.arrayContaining([
        'jost-cyrillic-400-normal.woff',
        // Jost's Cyrillic is Russian: the Ukrainian ї is Inter's.
        'inter-cyrillic-400-normal.woff',
        'inter-greek-400-normal.woff',
      ]),
    );
    for (const char of 'КиївΑθήναĐàẵ') expect(drawn(both, char), char).not.toBe('');
    expect(new Set([...'КиївΑθήν'].map((c) => drawn(both, c))).size).toBe(8);
    // An italic serif takes EB Garamond's italic.
    const serif = { font: 'cormorant-garamond', weight: 500, style: 'italic' } as const;
    expect((await faces(serif, 'Αθήνα')).map((f) => f.name)).toContain(
      'eb-garamond-greek-500-italic.woff',
    );
  });

  it('borrows a letter from the stand-in font when the deck’s own lacks it', async () => {
    const lost = {
      jost: 'Mùa mưa Ləman Kṛṣṇa ₺',
      'dm-sans': 'Mưa Kṛṣṇa',
      'dm-serif-display': 'Mưa Ĩ Ũ Ŵyn Ləman ẞ',
      'playfair-display': 'Kṛṣṇa ₽',
    } as const;
    for (const [font, text] of Object.entries(lost)) {
      const face = await faces(nearestFace(font as keyof typeof lost, 400, 'normal'), text);
      for (const char of text.replaceAll(' ', '')) {
        expect(textPath(face, char, { size: 40 }, 0, 40), `${char} in ${font}`).not.toBe('');
      }
    }
  });

  it('asks once for a file that isn’t there', async () => {
    const asked: string[] = [];
    const counting = woffFaces((file) => {
      asked.push(file);
      return read(file);
    });
    const key = { font: 'jost', weight: 400, style: 'normal' } as const;
    await counting(key, 'Αθήνα 🎉');
    await counting(key, 'Αθήνα 🎉');
    expect(asked).toContain('jost-greek-400-normal.woff');
    expect(new Set(asked).size).toBe(asked.length);
  });

  it('keeps an accent in the part of the letter it belongs to', async () => {
    const face = await faces({ font: 'jost', weight: 400, style: 'normal' }, 'за\u0301мок');
    expect(textParts(face, 'за\u0301мок', { size: 40 }, 0).map((p) => p.text)).toEqual([
      'за\u0301мок',
    ]);
  });

  it('draws any space as a space, and cuts by what is drawn', async () => {
    const face = await faces({ font: 'jost', weight: 400, style: 'normal' });
    const at = { size: 40 };
    for (const text of ['A\tB', 'A\u202fB']) {
      expect(measureText(face, text, at)).toBe(measureText(face, 'A B', at));
    }
    expect(fitText(face, `🎉 ${'W'.repeat(60)}`, at, 400)).toMatch(/^W{3,}…$/);
    expect(fitText(face, 'Party 🎉 and much more', at, 160)).toBe('Party…');
  });

  it('cuts a line full of punctuation in no time', async () => {
    const bytes = await read('jost-latin-400-normal.woff');
    if (!bytes) throw new Error('Jost is missing');
    const face = [await readWoff(bytes)];
    const at = { size: 40 };
    expect(fitText(face, 'Lisbon, · and much more', at, 160)).toBe('Lisbon…');
    const long = `Party${','.repeat(50_000)}on`;
    const width = measureText(face, `${long}…`, at);
    const start = performance.now();
    expect(fitText(face, `${long} ${'W'.repeat(20)}`, at, width)).toBe(`${long}…`);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('leaves out what no font here can draw, instead of an empty box', async () => {
    const face = await faces({ font: 'jost', weight: 400, style: 'normal' });
    const at = { size: 40 };
    for (const text of ['Party 🎉', '🎉 Party', 'Party 👩‍👩‍👧']) {
      expect(measureText(face, text, at), text).toBe(measureText(face, 'Party', at));
      expect(textPath(face, text, at, 0, 40), text).toBe(textPath(face, 'Party', at, 0, 40));
    }
    expect(measureText(face, 'A 🎉 B', at)).toBe(measureText(face, 'A B', at));
    expect(textPath(face, '夏祭り', at, 0, 40)).toBe('');
    // A letter typed as two (e + accent) is drawn as the one it stands for.
    expect(textPath(face, 'Cafe\u0301', at, 0, 40)).toBe(textPath(face, 'Café', at, 0, 40));
    // Spaces someone typed stay as they are.
    expect(measureText(face, 'A  B', at)).toBeGreaterThan(measureText(face, 'A B', at));
  });

  it('gives a line’s parts by the file each is drawn from', async () => {
    const face = await faces({ font: 'jost', weight: 400, style: 'normal' });
    const parts = textParts(face, 'Łódź trip 🎉', { size: 40 }, 10);
    expect(parts.map((p) => [p.text, p.file.name])).toEqual([
      ['Ł', 'jost-latin-ext-400-normal.woff'],
      ['ód', 'jost-latin-400-normal.woff'],
      ['ź', 'jost-latin-ext-400-normal.woff'],
      ['trip', 'jost-latin-400-normal.woff'],
    ]);
    expect(parts[0]?.x).toBe(10);
    expect(parts[1]?.x).toBeCloseTo(10 + measureText(face, 'Ł', { size: 40 }));
    expect(parts[3]?.x).toBeCloseTo(10 + measureText(face, 'Łódź ', { size: 40 }));
  });

  it('refuses what isn’t a WOFF', async () => {
    await expect(readWoff(new Uint8Array(64))).rejects.toThrow(FontError);
  });

  it('picks the nearest face a font has', () => {
    expect(nearestFace('dm-serif-display', 500, 'italic')).toEqual({
      font: 'dm-serif-display',
      weight: 400,
      style: 'italic',
    });
    // Baloo 2 has no italic: upright instead.
    expect(nearestFace('baloo-2', 500, 'italic')).toMatchObject({ style: 'normal', weight: 500 });
  });
});

describe('the card’s layout', () => {
  it('puts the deck’s name on top and the title over the days left', async () => {
    const { layout } = await layoutCard(moment(), faces);
    expect(layout.background).toBe('glow');
    const [label, when, date, title] = layout.runs;
    expect(label).toMatchObject({ text: 'SUMMER IN LISBON', y: 90 });
    expect(when).toMatchObject({ text: 'In 42 days', color: classic.tokens.accent });
    expect(date?.text).toBe('14 MARCH 2027');
    expect(title).toMatchObject({ text: 'Fado night', size: 88 });
    expect((title?.y ?? 0) < (when?.y ?? 0)).toBe(true);
  });

  it('shrinks a long title to two lines, and cuts what still doesn’t fit', async () => {
    const long = await layoutCard(
      moment({ title: 'Grandma turns ninety and the whole family gathers at the lake house' }),
      faces,
    );
    const lines = long.layout.runs.filter((r) => r.color === classic.tokens.text);
    expect(lines).toHaveLength(2);
    expect(lines[0]?.size).toBeLessThan(88);
    const endless = await layoutCard(moment({ title: 'word '.repeat(80) }), faces);
    const cut = endless.layout.runs.filter((r) => r.color === classic.tokens.text);
    expect(cut).toHaveLength(2);
    expect(cut[1]?.text).toMatch(/ word…$/);
    // One word longer than the line is still cut inside it.
    const one = await layoutCard(moment({ title: 'w'.repeat(200) }), faces);
    expect(one.layout.runs.at(-1)?.text).toMatch(/^w{10,}…$/);
  });

  it('shows neither a photograph nor a title on a password deck’s card', async () => {
    const { layout, faces: loaded } = await layoutCard({ kind: 'private' }, faces);
    expect(layout.background).toBe('private');
    expect(layout.runs.map((r) => r.text)).toEqual(['A PRIVATE DECK', 'Shared with a password']);
    expect(cardSvg(layout, loaded)).toMatch(/^<svg [^>]*width="1200" height="630"/);
  });

  it('cuts a photograph around its focus point', () => {
    // A tall photo scaled to the card's width; the focus near the bottom.
    expect(coverCrop(1000, 2000, { x: 0.5, y: 0.9 })).toMatchObject({
      width: 1200,
      height: 2400,
      left: 0,
      top: 1770,
    });
    expect(coverCrop(4000, 1000, { x: 0, y: 0.5 })).toMatchObject({ left: 0, top: 0 });
    expect(coverCrop(4000, 1000, { x: 1, y: 0.5 }).left).toBe(2520 - 1200);
  });
});

describe('painting cards', () => {
  const render = sharpCardRenderer(faces);

  it('paints a 1200 × 630 JPEG over the photograph, cut at its focus', async () => {
    // Left half red, right half blue; a focus on the right shows blue at the card's middle.
    const photo = await sharp({
      create: { width: 3000, height: 1000, channels: 3, background: '#ff0000' },
    })
      .composite([
        {
          input: await sharp({
            create: { width: 1500, height: 1000, channels: 3, background: '#0000ff' },
          })
            .png()
            .toBuffer(),
          left: 1500,
          top: 0,
        },
      ])
      .png()
      .toBuffer();
    const card = await render(moment({ focus: { x: 0.95, y: 0.5 } }), new Uint8Array(photo));
    const meta = await sharp(card).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: CARD_WIDTH, height: CARD_HEIGHT });
    const { data } = await sharp(card)
      .extract({ left: 600, top: 300, width: 1, height: 1 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data[2] ?? 0).toBeGreaterThan(data[0] ?? 0);
  });

  it('paints the theme’s gradient for no photograph, or one it can’t read', async () => {
    for (const photo of [null, new Uint8Array([1, 2, 3])]) {
      const card = await render(moment({ focus: photo ? { x: 0.5, y: 0.5 } : null }), photo);
      expect((await sharp(card).metadata()).width).toBe(CARD_WIDTH);
    }
    const neutral = await render({ kind: 'private' }, null);
    expect((await sharp(neutral).metadata()).format).toBe('jpeg');
  });

  it('draws the backdrop as a PNG for runtimes without SVG', async () => {
    const { layout } = await layoutCard(moment({ focus: { x: 0.5, y: 0.5 } }), faces);
    const png = await cardBackdrop({ ...layout, background: 'photo' });
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: CARD_WIDTH, height: CARD_HEIGHT, channels: 4 });
    const alpha = (y: number) => data[(y * CARD_WIDTH + 600) * 4 + 3] ?? 0;
    // See-through over the photograph near the top third, dark at the bottom.
    expect(alpha(160)).toBeLessThan(40);
    expect(alpha(CARD_HEIGHT - 1)).toBeGreaterThan(200);
    const glow = await cardBackdrop({ ...layout, background: 'glow' });
    const opaque = await sharp(glow).raw().toBuffer();
    expect(opaque[3]).toBe(255);
  });
});

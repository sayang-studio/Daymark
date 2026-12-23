// The preview card (M15): the 1200 × 630 picture a shared link shows in messages and on social
// media, with a moment's photograph at its focus point, its title and the days left. This file
// lays the card out (pure, the same on Node and Workers); `sharp.ts` and the server's
// `cf-images.ts` paint it.
import {
  FONTS,
  OTHER_SUBSETS,
  STAND_IN,
  THEMES,
  hasItalic,
  kindOf,
  type FontId,
  type FontSubset,
  type Theme,
} from '@daymark/core';

import {
  FontError,
  fitText,
  measureText,
  readWoff,
  textPath,
  wrapText,
  type Face,
  type FontFile,
} from './font';

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;
const PAD = 72;
const TEXT_WIDTH = CARD_WIDTH - PAD * 2;

export type CardTheme = Pick<
  Theme,
  'ink' | 'accent' | 'text' | 'label' | 'display' | 'body' | 'headline' | 'scrim'
> & {
  /** The gradient behind a moment without photos, as in the presentation. */
  glow: readonly [string, string, string];
};

export type CardSpec =
  | {
      kind: 'moment';
      /** Small, at the top: the deck's name. */
      label: string;
      title: string;
      /** `In 42 days`; null for a deck with no moments. */
      when: string | null;
      /** `14 March 2027`, beside `when`. */
      date: string | null;
      theme: CardTheme;
      /** Where the photograph's focus point is (0–1 each way); null for no photograph. */
      focus: { x: number; y: number } | null;
    }
  /** A password deck's card: neither its photograph nor its title. */
  | { kind: 'private' };

/** Paints a card: JPEG bytes. `photo` is the image file for a moment card with a focus point. */
export type CardRenderer = (spec: CardSpec, photo: Uint8Array | null) => Promise<Uint8Array>;

export type FaceKey = { font: FontId; weight: number; style: 'normal' | 'italic' };

/**
 * Loads a face's WOFF files: Latin and Latin Extended, and those of the other alphabets in `text`.
 */
export type FaceLoader = (face: FaceKey, text?: string) => Promise<Face>;

/** The file name of a face's WOFF in one subset, as the build copies it from @fontsource. */
export const fontFile = ({ font, weight, style }: FaceKey, subset: FontSubset) =>
  `${font}-${subset}-${String(weight)}-${style}.woff`;

/** A loader that reads WOFF files by name and keeps each file once it has read it. */
export function woffFaces(read: (file: string) => Promise<Uint8Array | null>): FaceLoader {
  const cache = new Map<string, Promise<FontFile | null>>();
  const load = (name: string, needed = false) => {
    let found = cache.get(name);
    if (!found) {
      found = read(name).then(async (bytes) => {
        // Without its Latin file a face would set no words at all: fail rather than keep that.
        // The folder itself may be missing for a moment, so what else wasn't there is forgotten.
        if (!bytes && needed) {
          cache.clear();
          throw new FontError(`No font file ${name}`);
        }
        return bytes ? { ...(await readWoff(bytes)), name } : null;
      });
      // A failed read may work next time; a file that isn't there is remembered as such.
      found.catch(() => cache.delete(name));
      cache.set(name, found);
    }
    return found;
  };
  /** A face's Latin files, and those of the other alphabets the letters are from. */
  const own = async (face: FaceKey, letters: readonly string[]) => {
    const others = OTHER_SUBSETS.filter(([, has]) => letters.some((c) => has.test(c)));
    const files = await Promise.all([
      load(fontFile(face, 'latin'), true),
      load(fontFile(face, 'latin-ext')),
      ...others.map(([subset]) => load(fontFile(face, subset))),
    ]);
    return files.filter((f) => f !== null);
  };
  return async (face, text = '') => {
    const letters = [...new Set(text.normalize('NFC'))];
    const files = await own(face, letters);
    // A letter the font lacks (Jost has no “ư” or “ə”) comes from a font of the same kind.
    const lost = letters.filter(
      (c) =>
        /[\p{L}\p{M}\p{N}\p{P}\p{Sc}]/u.test(c) &&
        !files.some((f) => f.glyphFor(c.codePointAt(0) ?? 0)),
    );
    if (lost.length === 0) return files;
    const stand = nearestFace(STAND_IN[kindOf(face.font)], face.weight, face.style);
    return [...files, ...(await own(stand, lost))];
  };
}

/** The face nearest to the one wanted that the font has: same style first, then upright. */
export function nearestFace(font: FontId, weight: number, style: 'normal' | 'italic'): FaceKey {
  const faces = FONTS[font].faces;
  const pick = (s: 'normal' | 'italic') =>
    faces
      .filter(([, fs]) => fs === s)
      .sort((a, b) => Math.abs(a[0] - weight) - Math.abs(b[0] - weight))[0];
  const found = pick(style) ?? pick('normal') ?? faces[0];
  return { font, weight: found?.[0] ?? 400, style: found?.[1] ?? 'normal' };
}

/** One line of text on the card, its baseline starting at (`x`, `y`). */
export type CardRun = {
  text: string;
  face: FaceKey;
  size: number;
  tracking: number;
  color: string;
  opacity: number;
  x: number;
  y: number;
};

export type CardLayout = {
  /** `photo`: the photograph, then the scrim; `glow`: the theme's gradient, then the scrim. */
  background: 'photo' | 'glow' | 'private';
  theme: CardTheme;
  runs: CardRun[];
  /** Short gold rules, as on the password gate: x, y, width. */
  rules: { x: number; y: number; width: number; color: string }[];
};

const CLASSIC = THEMES[0]?.tokens;
const PRIVATE_THEME: CardTheme = {
  ink: CLASSIC?.ink ?? '#2e1f24',
  accent: CLASSIC?.accent ?? '#d8a657',
  text: CLASSIC?.text ?? '#fbf3ef',
  label: CLASSIC?.label ?? '#f6d9d8',
  display: 'cormorant-garamond',
  body: 'jost',
  headline: 'serif-italic',
  scrim: 0.86,
  glow: ['#7a4a5c', '#c97b92', '#f0c896'],
};

const fit = (face: Face, text: string, size: number, tracking: number, width: number) =>
  fitText(face, text, { size, tracking }, width);

const upper = (s: string) => s.toLocaleUpperCase('en');

const TITLE_SIZES = [88, 76, 66, 58, 52];

/** Where every word on the card goes, measured with the faces it is set in. */
export async function layoutCard(
  spec: CardSpec,
  faces: FaceLoader,
): Promise<{ layout: CardLayout; faces: Map<string, Face> }> {
  const loaded = new Map<string, Face>();
  const words = spec.kind === 'moment' ? `${spec.label} ${spec.title} ${upper(spec.label)}` : '';
  const load = async (key: FaceKey) => {
    const face = await faces(key, words);
    loaded.set(fontFile(key, 'latin'), face);
    return face;
  };
  if (spec.kind === 'private') {
    const t = PRIVATE_THEME;
    const labelKey = nearestFace(t.body, 500, 'normal');
    const titleKey = nearestFace(t.display, 500, 'italic');
    const [labelFace, titleFace] = await Promise.all([load(labelKey), load(titleKey)]);
    const label = upper('A private deck');
    const title = 'Shared with a password';
    const labelW = measureText(labelFace, label, { size: 22, tracking: 0.32 });
    const titleW = measureText(titleFace, title, { size: 72 });
    return {
      layout: {
        background: 'private',
        theme: t,
        runs: [
          {
            text: label,
            face: labelKey,
            size: 22,
            tracking: 0.32,
            color: t.label,
            opacity: 1,
            x: (CARD_WIDTH - labelW) / 2,
            y: 262,
          },
          {
            text: title,
            face: titleKey,
            size: 72,
            tracking: 0,
            color: t.text,
            opacity: 1,
            x: (CARD_WIDTH - titleW) / 2,
            y: 372,
          },
        ],
        rules: [{ x: CARD_WIDTH / 2 - 24, y: 296, width: 48, color: t.accent }],
      },
      faces: loaded,
    };
  }

  const t = spec.theme;
  const italic = hasItalic(t.display) ? 'italic' : 'normal';
  const labelKey = nearestFace(t.body, 500, 'normal');
  const dateKey = nearestFace(t.body, 400, 'normal');
  const titleKey =
    t.headline === 'sans'
      ? nearestFace(t.body, 300, 'normal')
      : nearestFace(t.display, 500, t.headline === 'serif-italic' ? 'italic' : 'normal');
  const whenKey = nearestFace(t.display, 500, italic);
  const [labelFace, dateFace, titleFace, whenFace] = await Promise.all(
    [labelKey, dateKey, titleKey, whenKey].map(load),
  );
  const runs: CardRun[] = [];
  const base = CARD_HEIGHT - PAD;

  const label = fit(labelFace as Face, upper(spec.label), 22, 0.28, TEXT_WIDTH);
  runs.push({
    text: label,
    face: labelKey,
    size: 22,
    tracking: 0.28,
    color: t.label,
    opacity: 1,
    x: PAD,
    y: PAD + 18,
  });

  let titleBase = base;
  if (spec.when) {
    const whenSize = 48;
    const whenText = fit(whenFace as Face, spec.when, whenSize, 0, TEXT_WIDTH);
    runs.push({
      text: whenText,
      face: whenKey,
      size: whenSize,
      tracking: 0,
      color: t.accent,
      opacity: 1,
      x: PAD,
      y: base,
    });
    const whenW = measureText(whenFace as Face, whenText, { size: whenSize });
    const room = TEXT_WIDTH - whenW - 28;
    if (spec.date && room > 120) {
      const date = fit(dateFace as Face, upper(spec.date), 20, 0.16, room);
      runs.push({
        text: date,
        face: dateKey,
        size: 20,
        tracking: 0.16,
        color: t.label,
        opacity: 0.9,
        x: PAD + whenW + 28,
        y: base - 4,
      });
    }
    titleBase = base - whenSize - 26;
  }

  // The largest size that fits the title in two lines; at the smallest, cut the second line.
  const tf = titleFace as Face;
  let size = TITLE_SIZES[TITLE_SIZES.length - 1] ?? 52;
  let lines: string[] = [];
  for (const s of TITLE_SIZES) {
    lines = wrapText(tf, spec.title, s, TEXT_WIDTH);
    size = s;
    if (lines.length <= 2 && lines.every((l) => measureText(tf, l, { size: s }) <= TEXT_WIDTH))
      break;
  }
  if (lines.length > 2) lines = [lines[0] ?? '', lines.slice(1).join(' ')];
  lines = lines.map((l) => fit(tf, l, size, 0, TEXT_WIDTH));
  const leading = Math.round(size * 1.04);
  lines.forEach((text, i) => {
    runs.push({
      text,
      face: titleKey,
      size,
      tracking: 0,
      color: t.text,
      opacity: 1,
      x: PAD,
      y: titleBase - (lines.length - 1 - i) * leading,
    });
  });

  return {
    layout: { background: spec.focus ? 'photo' : 'glow', theme: t, runs, rules: [] },
    faces: loaded,
  };
}

/** The faces a layout's runs use, by file name; filled by `layoutCard`. */
const faceOf = (faces: Map<string, Face>, key: FaceKey): Face =>
  faces.get(fontFile(key, 'latin')) ?? [];

/** Ink with an alpha, for SVG stops. */
const stop = (offset: string, color: string, opacity: number) =>
  `<stop offset="${offset}" stop-color="${color}" stop-opacity="${String(opacity)}"/>`;

/**
 * The card as SVG: the gradient for a card without a photograph, the scrim, and every word as
 * outlines. Over a photograph, this is laid on top of it.
 */
export function cardSvg(layout: CardLayout, faces: Map<string, Face>): string {
  const t = layout.theme;
  const defs: string[] = [];
  const shapes: string[] = [];
  if (layout.background === 'private') {
    // The password gate's gradient, top to bottom.
    defs.push(
      `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1">${stop('0', t.ink, 1)}${stop('0.38', t.glow[0], 1)}${stop('0.7', t.glow[1], 1)}${stop('1', t.ink, 1)}</linearGradient>`,
    );
    shapes.push(
      `<rect width="${String(CARD_WIDTH)}" height="${String(CARD_HEIGHT)}" fill="url(#g)"/>`,
    );
  } else {
    if (layout.background === 'glow') {
      defs.push(
        `<linearGradient id="g" x1="0.3" y1="0" x2="0.7" y2="1">${stop('0', t.glow[0], 1)}${stop('0.48', t.glow[1], 1)}${stop('0.72', t.glow[2], 1)}${stop('1', t.ink, 1)}</linearGradient>`,
        `<radialGradient id="v" cx="0.7" cy="0.3" r="0.9">${stop('0', t.ink, 0)}${stop('1', t.ink, 0.55)}</radialGradient>`,
      );
      shapes.push(
        `<rect width="${String(CARD_WIDTH)}" height="${String(CARD_HEIGHT)}" fill="url(#g)"/>`,
        `<rect width="${String(CARD_WIDTH)}" height="${String(CARD_HEIGHT)}" fill="url(#v)"/>`,
      );
    }
    // The presentation's scrim, a little stronger at the top for the deck's name.
    defs.push(
      `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1">${stop('0', t.ink, 0.55)}${stop('0.26', t.ink, 0.08)}${stop('0.5', t.ink, 0.3)}${stop('1', t.ink, Math.max(0.75, t.scrim))}</linearGradient>`,
    );
    shapes.push(
      `<rect width="${String(CARD_WIDTH)}" height="${String(CARD_HEIGHT)}" fill="url(#s)"/>`,
    );
  }
  for (const rule of layout.rules) {
    shapes.push(
      `<rect x="${String(rule.x)}" y="${String(rule.y)}" width="${String(rule.width)}" height="2" fill="${rule.color}"/>`,
    );
  }
  for (const run of layout.runs) {
    const d = textPath(faceOf(faces, run.face), run.text, run, run.x, run.y);
    if (d)
      shapes.push(`<path d="${d}" fill="${run.color}" fill-opacity="${String(run.opacity)}"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${String(CARD_WIDTH)}" height="${String(CARD_HEIGHT)}" viewBox="0 0 ${String(CARD_WIDTH)} ${String(CARD_HEIGHT)}"><defs>${defs.join('')}</defs>${shapes.join('')}</svg>`;
}

/** Where to cut a photograph of `width` × `height` so it covers the card around its focus point. */
export function coverCrop(
  width: number,
  height: number,
  focus: { x: number; y: number },
): { scale: number; width: number; height: number; left: number; top: number } {
  const scale = Math.max(CARD_WIDTH / width, CARD_HEIGHT / height);
  const w = Math.max(CARD_WIDTH, Math.round(width * scale));
  const h = Math.max(CARD_HEIGHT, Math.round(height * scale));
  const clamp = (v: number, max: number) => Math.min(Math.max(0, Math.round(v)), max);
  return {
    scale,
    width: w,
    height: h,
    left: clamp(focus.x * w - CARD_WIDTH / 2, w - CARD_WIDTH),
    top: clamp(focus.y * h - CARD_HEIGHT / 2, h - CARD_HEIGHT),
  };
}

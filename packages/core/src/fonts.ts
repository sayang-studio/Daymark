// The typefaces themes may use, all self-hosted from @fontsource. This file imports nothing, so
// the server's build script (Node, type stripping) and the deck's browser bundle can read it too.

export const FONT_IDS = [
  'cormorant-garamond',
  'jost',
  'fraunces',
  'dm-sans',
  'playfair-display',
  'montserrat',
  'eb-garamond',
  'inter',
  'baloo-2',
  'nunito',
  'dm-serif-display',
] as const;

/** A font's id is its @fontsource package name, so the build finds its files from it. */
export type FontId = (typeof FONT_IDS)[number];

type Face = readonly [weight: number, style: 'normal' | 'italic'];

export type Font = {
  family: string;
  /** What shows while the font loads, or if it never does. */
  fallback: string;
  /** The faces the build copies: what the deck's styles ask for, where the font has them. */
  faces: readonly Face[];
};

/** A display face: headlines (upright or italic) and numerals. */
const DISPLAY: readonly Face[] = [
  [400, 'normal'],
  [500, 'normal'],
  [500, 'italic'],
];
/** A body face: labels, the light headline and light numerals. */
const BODY: readonly Face[] = [
  [300, 'normal'],
  [400, 'normal'],
  [500, 'normal'],
];
const SERIF = "Georgia, 'Times New Roman', serif";
const SANS = "system-ui, -apple-system, 'Segoe UI', sans-serif";

export const FONTS: Record<FontId, Font> = {
  'cormorant-garamond': {
    family: 'Cormorant Garamond',
    fallback: `'Cormorant', ${SERIF}`,
    faces: DISPLAY,
  },
  jost: { family: 'Jost', fallback: `'Futura', ${SANS}`, faces: BODY },
  fraunces: { family: 'Fraunces', fallback: SERIF, faces: DISPLAY },
  'dm-sans': { family: 'DM Sans', fallback: SANS, faces: BODY },
  'playfair-display': { family: 'Playfair Display', fallback: SERIF, faces: DISPLAY },
  montserrat: { family: 'Montserrat', fallback: SANS, faces: BODY },
  'eb-garamond': { family: 'EB Garamond', fallback: SERIF, faces: DISPLAY },
  inter: { family: 'Inter', fallback: SANS, faces: BODY },
  // Baloo 2 has no italic; the arrival words stay upright in its theme.
  'baloo-2': {
    family: 'Baloo 2',
    fallback: SANS,
    faces: [
      [400, 'normal'],
      [500, 'normal'],
    ],
  },
  nunito: { family: 'Nunito', fallback: SANS, faces: BODY },
  // One weight only, upright and italic.
  'dm-serif-display': {
    family: 'DM Serif Display',
    fallback: SERIF,
    faces: [
      [400, 'normal'],
      [400, 'italic'],
    ],
  },
};

/** The fonts every page links (`fonts.css`): the default theme's, also the site's own. */
export const BASE_FONTS: readonly FontId[] = ['cormorant-garamond', 'jost'];

/** A CSS font-family value: the font, then its fallbacks. */
export function fontStack(id: FontId): string {
  const font = FONTS[id];
  return `'${font.family}', ${font.fallback}`;
}

/** Whether the font has an italic face, so italic text doesn't fall back to a slanted upright. */
export function hasItalic(id: FontId): boolean {
  return FONTS[id].faces.some(([, style]) => style === 'italic');
}

/** The parts @fontsource cuts a font into. */
export type FontSubset =
  'latin' | 'latin-ext' | 'vietnamese' | 'greek' | 'greek-ext' | 'cyrillic' | 'cyrillic-ext';

/**
 * The alphabets beyond Latin that preview cards, prints and e-ink pictures can draw, each with the
 * characters its files hold. The browser doesn't use them: it has fonts of its own to fall back on.
 */
export const OTHER_SUBSETS: readonly (readonly [FontSubset, RegExp])[] = [
  ['vietnamese', /[\u0128\u0129\u0168\u0169\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9\u20ab]/],
  ['greek', /[\u0370-\u03ff]/],
  ['greek-ext', /[\u1f00-\u1fff]/],
  ['cyrillic', /[\u0400-\u052f\u2116]/],
  ['cyrillic-ext', /[\u0460-\u052f\u1c80-\u1c8a\ua640-\ua69f]/],
];

/** Whether a font is one for headlines (a serif) or for running words. */
export const kindOf = (id: FontId): 'serif' | 'sans' =>
  FONTS[id].fallback.endsWith(SERIF) ? 'serif' : 'sans';

/** The font that stands in for an alphabet a font lacks; both have every one above. */
export const STAND_IN: Record<'serif' | 'sans', FontId> = { serif: 'eb-garamond', sans: 'inter' };

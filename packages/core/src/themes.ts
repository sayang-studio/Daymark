// The curated themes, designed on the themes canvas (docs/design.md). Only type imports, so the
// deck's browser bundle can read this without zod.
import type { FontId } from './fonts';
import type { Theme, ThemeId } from './schema';

/** What a theme sets; the countdown layout, slide length and Ken Burns switch stay their own. */
export const LOOK_KEYS = [
  'ink',
  'accent',
  'accentSoft',
  'text',
  'label',
  'display',
  'body',
  'headline',
  'digits',
  'scrim',
  'transition',
  'kenBurnsStrength',
] as const satisfies readonly (keyof Theme)[];

export type ThemeTokens = Pick<Theme, (typeof LOOK_KEYS)[number]>;

export type ThemePreset = {
  id: ThemeId;
  /** What the editor calls it, and a few words on its look. */
  name: string;
  hint: string;
  tokens: ThemeTokens;
  /** The gradient shown for a moment without photos, top left to bottom right. */
  glow: readonly [string, string, string];
};

/** The themes in the order the editor offers them. */
export const THEMES: readonly ThemePreset[] = [
  {
    id: 'classic',
    name: 'Classic',
    hint: 'Plum and gold',
    tokens: {
      ink: '#2e1f24',
      accent: '#d8a657',
      accentSoft: '#f0c896',
      text: '#fbf3ef',
      label: '#f6d9d8',
      display: 'cormorant-garamond',
      body: 'jost',
      headline: 'serif-italic',
      digits: 'display',
      scrim: 0.86,
      transition: 'fade',
      kenBurnsStrength: 'standard',
    },
    glow: ['#7a4a5c', '#c97b92', '#f0c896'],
  },
  {
    id: 'summer',
    name: 'Summer',
    hint: 'Sea, coral and sun',
    tokens: {
      ink: '#0f2f3a',
      accent: '#ff9f5a',
      accentSoft: '#ffd27a',
      text: '#fffaf0',
      label: '#ffe2bf',
      display: 'fraunces',
      body: 'dm-sans',
      headline: 'serif-italic',
      digits: 'display',
      scrim: 0.84,
      transition: 'bloom',
      kenBurnsStrength: 'strong',
    },
    glow: ['#1f6f7a', '#ff9f5a', '#ffd27a'],
  },
  {
    id: 'winter',
    name: 'Winter',
    hint: 'Pine and cranberry',
    tokens: {
      ink: '#13241f',
      accent: '#e46a6a',
      accentSoft: '#f3d488',
      text: '#f7f4ee',
      label: '#e3ecdf',
      display: 'playfair-display',
      body: 'montserrat',
      headline: 'serif-italic',
      digits: 'display',
      scrim: 0.88,
      transition: 'slow',
      kenBurnsStrength: 'subtle',
    },
    glow: ['#2f5446', '#9c3b42', '#f3d488'],
  },
  {
    id: 'quiet',
    name: 'Quiet',
    hint: 'Black and white',
    tokens: {
      ink: '#161616',
      accent: '#e8e6e1',
      accentSoft: '#ffffff',
      text: '#f4f4f2',
      label: '#d2d2ce',
      display: 'eb-garamond',
      body: 'inter',
      headline: 'serif',
      digits: 'light',
      scrim: 0.84,
      transition: 'quick',
      kenBurnsStrength: 'subtle',
    },
    glow: ['#3a3a3a', '#8a8a86', '#d2d2ce'],
  },
  {
    id: 'party',
    name: 'Party',
    hint: 'Grape, yellow and mint',
    tokens: {
      ink: '#2a1846',
      accent: '#ffd23f',
      accentSoft: '#8fe6d6',
      text: '#fffaf2',
      label: '#ffd6ec',
      display: 'baloo-2',
      body: 'nunito',
      headline: 'serif',
      digits: 'display',
      scrim: 0.84,
      transition: 'bloom',
      kenBurnsStrength: 'strong',
    },
    glow: ['#5b3a9a', '#ff7eb6', '#ffd23f'],
  },
  {
    id: 'coast',
    name: 'Coast',
    hint: 'Navy and sea foam',
    tokens: {
      ink: '#0f1b2d',
      accent: '#7cc6d6',
      accentSoft: '#bfe6ef',
      text: '#f3f7fb',
      label: '#d3e3f2',
      display: 'dm-serif-display',
      body: 'dm-sans',
      headline: 'sans',
      digits: 'display',
      scrim: 0.86,
      transition: 'fade',
      kenBurnsStrength: 'standard',
    },
    glow: ['#1d3a5c', '#4f8fa8', '#bfe6ef'],
  },
];

/** The theme with this id, or Classic for one this Daymark doesn't know. */
export function themePreset(id: ThemeId): ThemePreset {
  return THEMES.find((t) => t.id === id) ?? (THEMES[0] as ThemePreset);
}

/** The fonts a theme uses, without repeats. */
export function themeFonts(theme: Pick<Theme, 'display' | 'body'>): FontId[] {
  return theme.display === theme.body ? [theme.display] : [theme.display, theme.body];
}

// WCAG 2 contrast, for the test that every theme stays readable over its scrim.
const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
const linear = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = (rgb: readonly number[]) =>
  0.2126 * linear(rgb[0] ?? 0) + 0.7152 * linear(rgb[1] ?? 0) + 0.0722 * linear(rgb[2] ?? 0);
const rgbOf = (hex: string) => [0, 1, 2].map((i) => channel(hex, i));

/**
 * How dark the deck's scrim is, at least, from where its words begin (M28): the headline and the
 * countdown's numbers (large text, 3:1) from 55% of the moment's height down, the small unit
 * labels and the date (4.5:1) from 80% down. Measured on a phone, a tablet and two desktops; the
 * scrim's gradient in the deck's styles is built from these stops.
 */
export const SCRIM_BANDS = {
  large: { from: 0.55, alpha: 0.52 },
  small: { from: 0.8, alpha: 0.78 },
} as const;

/** The colour `top` at `alpha` laid over `bottom`, as an [r, g, b] triple. */
export function blend(top: string, alpha: number, bottom: string): number[] {
  const t = rgbOf(top);
  const b = rgbOf(bottom);
  return t.map((c, i) => c * alpha + (b[i] ?? 0) * (1 - alpha));
}

/** The contrast ratio between a colour and a ground, from 1 to 21. */
export function contrastRatio(fg: string, ground: string | readonly number[]): number {
  const a = luminance(rgbOf(fg));
  const b = luminance(typeof ground === 'string' ? rgbOf(ground) : ground);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

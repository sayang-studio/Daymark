// Tests for the themes.
import { describe, expect, it } from 'vitest';

import { FONT_IDS, FONTS } from './fonts';
import { DEFAULT_THEME, ThemeIdSchema } from './schema';
import { blend, contrastRatio, LOOK_KEYS, SCRIM_BANDS, THEMES, themePreset } from './themes';

const WHITE = '#ffffff';
const BLACK = '#000000';

describe('themes', () => {
  it('offers every theme id once, Classic first', () => {
    expect(THEMES.map((t) => t.id)).toEqual(ThemeIdSchema.options);
    expect(THEMES[0]?.id).toBe('classic');
  });

  it('keeps Classic the look from the first design', () => {
    const { preset, layout, countdown, slideSeconds, kenBurns, ...look } = DEFAULT_THEME;
    expect({ preset, layout, countdown, slideSeconds, kenBurns }).toEqual({
      preset: 'classic',
      layout: 'cinematic',
      countdown: 'full',
      slideSeconds: 6,
      kenBurns: true,
    });
    expect(look).toEqual({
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
    });
  });

  it('sets every look token in every theme', () => {
    for (const theme of THEMES)
      expect(Object.keys(theme.tokens).sort()).toEqual([...LOOK_KEYS].sort());
  });

  it('uses only fonts this Daymark hosts', () => {
    for (const { tokens } of THEMES) {
      expect(FONT_IDS).toContain(tokens.display);
      expect(FONT_IDS).toContain(tokens.body);
      expect(FONTS[tokens.body].faces.some(([w]) => w === 300)).toBe(true);
    }
  });

  // The words sit where the scrim is strongest: its tint at `scrim` over the photo. A white photo
  // is the worst case for light text, a black one for a light-tinted scrim.
  it.each(THEMES.map((t) => [t.name, t] as const))(
    '%s keeps text at 4.5:1 over its photo scrim',
    (_name, theme) => {
      const { ink, scrim, text, label, accentSoft, accent } = theme.tokens;
      for (const photo of [WHITE, BLACK]) {
        const ground = blend(ink, scrim, photo);
        expect(contrastRatio(text, ground)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(label, ground)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(accentSoft, ground)).toBeGreaterThanOrEqual(4.5);
        // The accent marks dots, rules and the route: a graphic, so 3:1.
        expect(contrastRatio(accent, ground)).toBeGreaterThanOrEqual(3);
      }
    },
  );

  // Where the words really sit the scrim is lighter than at its foot (M28, M11): the headline and
  // the numbers (large, 3:1) from its `large` band, the small labels (4.5:1) from its `small` one.
  it.each(THEMES.map((t) => [t.name, t] as const))(
    '%s keeps its words readable where they sit over a light or dark photo',
    (_name, theme) => {
      const { ink, scrim, text, label, accentSoft } = theme.tokens;
      expect(scrim).toBeGreaterThanOrEqual(SCRIM_BANDS.small.alpha);
      for (const photo of [WHITE, BLACK]) {
        const large = blend(ink, SCRIM_BANDS.large.alpha, photo);
        expect(contrastRatio(text, large)).toBeGreaterThanOrEqual(3);
        const small = blend(ink, SCRIM_BANDS.small.alpha, photo);
        for (const colour of [text, label, accentSoft]) {
          expect(contrastRatio(colour, small)).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );

  it('falls back to Classic for an id it does not know', () => {
    expect(themePreset('disco' as never).id).toBe('classic');
  });

  it('measures contrast as WCAG does', () => {
    expect(contrastRatio(WHITE, BLACK)).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', WHITE)).toBeCloseTo(4.48, 2);
    expect(blend(BLACK, 0.5, WHITE)).toEqual([127.5, 127.5, 127.5]);
  });
});

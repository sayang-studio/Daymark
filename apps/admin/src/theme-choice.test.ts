// Tests for withTheme, choosing a theme preset or inheriting one.
import { describe, expect, it } from 'vitest';

import { withTheme } from './ThemePicker';

describe('withTheme', () => {
  const layer = {
    preset: 'winter',
    accent: '#123456',
    display: 'fraunces',
    countdown: 'days',
    kenBurns: false,
  } as const;

  it('drops the layer’s look tweaks and keeps its other choices', () => {
    expect(withTheme(layer, 'party')).toEqual({
      preset: 'party',
      countdown: 'days',
      kenBurns: false,
    });
  });

  it('leaves the theme to the layer below for the first tile', () => {
    expect(withTheme(layer, 'inherit')).toEqual({ countdown: 'days', kenBurns: false });
  });
});

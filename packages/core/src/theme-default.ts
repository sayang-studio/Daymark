// The default theme.
import type { Theme } from './schema';
import { themePreset } from './themes';

/** The look from the design canvas (`docs/design.md`). */
export const DEFAULT_THEME: Theme = {
  preset: 'classic',
  ...themePreset('classic').tokens,
  layout: 'cinematic',
  countdown: 'full',
  slideSeconds: 6,
  kenBurns: true,
};

// Tests for how the settings overview says each part stands.
import { DEFAULT_SETTINGS } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { partStatus } from './pages/Settings';

const instance = { mode: 'multi-user', mail: true } as const;

describe('partStatus', () => {
  it('names what is on, and says so when nothing is', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      imageSources: { uploads: true, library: true, urls: false },
      guestBooks: false,
      guestPhotos: false,
    };
    expect(partStatus(settings, instance).photographs).toBe('Uploads and library');
    expect(partStatus(settings, instance).guests).toBe('Off');
    expect(partStatus(settings, instance).limits).toBe('No limits');
  });

  it('sums up the limits, a limit of none included', () => {
    const quotas = { storageMb: 30, decks: 1, photos: null, videos: 0 };
    expect(partStatus({ ...DEFAULT_SETTINGS, quotas }, instance).limits).toBe(
      '30 MB · 1 deck · 0 videos each',
    );
  });

  it('says invitation only without mail, whatever the setting', () => {
    const settings = { ...DEFAULT_SETTINGS, registration: 'open' as const };
    expect(partStatus(settings, instance).joining).toBe('Open');
    expect(partStatus(settings, { ...instance, mail: false }).joining).toBe('Invitation only');
  });
});

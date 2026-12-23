// The one-time unlock (M52): more room and inviting to edit, only where an instance sells it.
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SETTINGS,
  InstanceSettingsSchema,
  mayInviteEditors,
  quotasFor,
  unlockedDecks,
} from './index';

const quotas = { storageMb: 30, decks: null, photos: null, videos: null };
const selling = { ...DEFAULT_SETTINGS, quotas, unlock: { on: true, storageMb: 1024, decks: 100 } };

describe('the unlock', () => {
  it('is off on a fresh instance, which limits nothing because of it', () => {
    expect(DEFAULT_SETTINGS.unlock.on).toBe(false);
    expect(mayInviteEditors({ ...DEFAULT_SETTINGS, quotas }, null)).toBe(true);
    expect(quotasFor({ ...DEFAULT_SETTINGS, quotas }, 'paid').storageMb).toBe(30);
  });

  it('gives the unlocked its room and the right to invite editors', () => {
    expect(quotasFor(selling, null).storageMb).toBe(30);
    expect(mayInviteEditors(selling, null)).toBe(false);
    for (const how of ['paid', 'granted', 'kept'] as const) {
      expect(quotasFor(selling, how).storageMb).toBe(1024);
      expect(mayInviteEditors(selling, how)).toBe(true);
    }
  });

  it('never makes a larger limit smaller, and leaves no limit as none', () => {
    expect(
      quotasFor({ ...selling, quotas: { ...quotas, storageMb: 4096 } }, 'paid').storageMb,
    ).toBe(4096);
    expect(
      quotasFor({ ...selling, quotas: { ...quotas, storageMb: null } }, 'paid').storageMb,
    ).toBeNull();
  });

  it('gives the unlocked more decks, where decks are limited at all', () => {
    const limited = { ...selling, quotas: { ...quotas, decks: 20 } };
    expect(quotasFor(limited, null).decks).toBe(20);
    expect(quotasFor(limited, 'paid').decks).toBe(100);
    expect(quotasFor({ ...limited, quotas: { ...quotas, decks: 200 } }, 'paid').decks).toBe(200);
    expect(quotasFor(selling, 'paid').decks).toBeNull();
    expect(quotasFor({ ...limited, unlock: { ...limited.unlock, on: false } }, 'paid').decks).toBe(
      20,
    );
    // Decks are limited on their own too, without a limit on storage.
    const only = { ...limited, quotas: { ...quotas, storageMb: null, decks: 20 } };
    expect(quotasFor(only, 'paid')).toMatchObject({ storageMb: null, decks: 100 });
    expect(unlockedDecks(limited)).toBe(100);
    expect(unlockedDecks(selling)).toBeNull();
  });

  it('reads settings saved before the unlock had decks', () => {
    const before = { ...DEFAULT_SETTINGS, unlock: { on: true, storageMb: 2048 } };
    expect(InstanceSettingsSchema.parse(before).unlock).toEqual({
      on: true,
      storageMb: 2048,
      decks: 100,
    });
  });
});

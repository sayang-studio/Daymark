// Tests for the people screen's words: last seen, second steps and device names.
import { describe, expect, it } from 'vitest';

import { deviceName } from './passkeys';
import {
  clearedInWords,
  lastSeen,
  neverConfirmed,
  onlyWayIn,
  secondStepLabel,
  unconfirmedInWords,
} from './pages/People';

describe('lastSeen', () => {
  const now = new Date(2026, 11, 5, 15, 0).getTime();
  it('says today, yesterday, a date or never', () => {
    expect(lastSeen(null, now)).toBe('Never');
    expect(lastSeen(new Date(2026, 11, 5, 0, 5).toISOString(), now)).toBe('Today');
    expect(lastSeen(new Date(2026, 11, 4, 23, 59).toISOString(), now)).toBe('Yesterday');
    expect(lastSeen(new Date(2026, 10, 28, 12, 0).toISOString(), now)).toBe('28 Nov 2026');
  });
});

describe('accounts whose address nobody confirmed (M51)', () => {
  it('are those that work without it, not those still waiting for their link', () => {
    expect(neverConfirmed({ emailConfirmed: false, mustConfirmEmail: false })).toBe(true);
    expect(neverConfirmed({ emailConfirmed: false, mustConfirmEmail: true })).toBe(false);
    expect(neverConfirmed({ emailConfirmed: true, mustConfirmEmail: false })).toBe(false);
  });
  it('are counted above the list, when there are any', () => {
    expect(unconfirmedInWords(0)).toBeNull();
    expect(unconfirmedInWords(1)).toMatch(/^1 account uses an address nobody has confirmed/);
    expect(unconfirmedInWords(3)).toMatch(/^3 accounts use an address nobody has confirmed/);
  });
});

describe('accounts whose provider was taken away (M35)', () => {
  const person = { password: false, providers: ['github' as const], passkeys: 0 };
  const only = (p: Partial<typeof person>, on: ('github' | 'google')[], mail = false) => {
    const { password, providers, passkeys } = { ...person, ...p };
    return onlyWayIn({ password, providers, secondStep: { app: false, passkeys } }, on, mail);
  };
  it('say how someone still gets in, or that they can’t', () => {
    expect(only({}, [])).toBe('No way to sign in');
    expect(only({}, ['google'], true)).toBe('Signs in by mail only');
  });
  it('say nothing while a password, a passkey or a provider still works', () => {
    expect(only({}, ['github'])).toBeNull();
    expect(only({ password: true }, [])).toBeNull();
    expect(only({ passkeys: 1 }, [])).toBeNull();
    // Someone who joined by a mailed link never had a provider to lose.
    expect(only({ providers: [] }, [], true)).toBeNull();
    expect(only({ providers: [] }, [])).toBe('No way to sign in');
  });
});

describe('second step in words (M31)', () => {
  it('names what someone signs in with', () => {
    expect(secondStepLabel({ app: false, passkeys: 0 })).toBe('Password only');
    expect(secondStepLabel({ app: true, passkeys: 0 })).toBe('App');
    expect(secondStepLabel({ app: false, passkeys: 1 })).toBe('Passkey');
    expect(secondStepLabel({ app: true, passkeys: 2 })).toBe('2 passkeys and app');
  });

  it('says what a password link turns off', () => {
    expect(clearedInWords({ app: false, passkeys: 0 })).toBeNull();
    expect(clearedInWords({ app: true, passkeys: 0 })).toBe('turns off their authenticator app');
    expect(clearedInWords({ app: false, passkeys: 1 })).toBe('removes their passkey');
    expect(clearedInWords({ app: true, passkeys: 2 })).toBe(
      'turns off their authenticator app and removes their 2 passkeys',
    );
  });
});

describe('deviceName', () => {
  it('names a new passkey after the browser and system', () => {
    const mac =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
    const android =
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
    expect(deviceName(mac)).toBe('Safari on macOS');
    expect(deviceName(android)).toBe('Chrome on Android');
    expect(
      deviceName('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'),
    ).toBe('Firefox on Linux');
  });
});

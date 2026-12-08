// Tests for when a second step is required, and recovery codes.
import { describe, expect, it } from 'vitest';

import { makeRecoveryCodes, normalizeRecoveryCode, secondStepRequired } from './second-step';

const random = (bytes: Uint8Array) => crypto.getRandomValues(bytes);

describe('secondStepRequired', () => {
  it('asks nobody, admins or everyone', () => {
    expect(secondStepRequired('off', 'admin')).toBe(false);
    expect(secondStepRequired('admins', 'admin')).toBe(true);
    expect(secondStepRequired('admins', 'user')).toBe(false);
    expect(secondStepRequired('everyone', 'user')).toBe(true);
  });
});

describe('recovery codes', () => {
  it('makes ten different codes in the shown form', () => {
    const codes = makeRecoveryCodes(random);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    for (const code of codes) expect(code).not.toMatch(/[01ilo]/);
  });

  it('spreads characters evenly, even from a skewed byte source', () => {
    // Bytes 248..255 would favour the first characters if they weren't skipped.
    let n = 0;
    const skewed = (bytes: Uint8Array) => bytes.map(() => (n++ % 2 ? 255 : 0));
    expect(makeRecoveryCodes(skewed)[0]).toBe('aaaaa-aaaaa');
  });

  it('reads a code however it was typed', () => {
    expect(normalizeRecoveryCode(' K7M2P-X9QRT ')).toBe('k7m2px9qrt');
    expect(normalizeRecoveryCode('k7m2p x9qrt')).toBe('k7m2px9qrt');
    expect(normalizeRecoveryCode('k7m2p-x9qr')).toBeNull();
    expect(normalizeRecoveryCode('k7m2p-x9qr0')).toBeNull();
  });
});

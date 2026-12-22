// Tests for deck passwords (M46).
import { scryptSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  addressKey,
  hashPassword,
  unlockToken,
  upgradedHash,
  validUnlock,
  verifyPassword,
} from './access';

const SECRET = 'a-test-secret-that-is-long-enough';

/** A deck password as it was stored before 1.0: N=2^14, r=8, p=1, three parts. */
function legacyHash(password: string): string {
  const salt = Buffer.alloc(16, 7);
  const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return ['scrypt', salt.toString('base64url'), hash.toString('base64url')].join('$');
}

describe('deck passwords (M46)', () => {
  it('hashes at today’s cost and checks it', async () => {
    const stored = await hashPassword('snowfall');
    expect(stored.split('$').slice(0, 2)).toEqual(['scrypt', '32768.8.3']);
    expect(await verifyPassword('snowfall', stored)).toBe(true);
    expect(await verifyPassword('sunshine', stored)).toBe(false);
    expect(await upgradedHash('snowfall', stored)).toBeNull();
  });

  it('still opens a deck hashed before 1.0, and moves it up keeping its salt', async () => {
    const old = legacyHash('snowfall');
    expect(await verifyPassword('snowfall', old)).toBe(true);
    const upgraded = (await upgradedHash('snowfall', old)) ?? '';
    expect(upgraded.split('$')[1]).toBe('32768.8.3');
    expect(upgraded.split('$')[2]).toBe(old.split('$')[1]);
    expect(await verifyPassword('snowfall', upgraded)).toBe(true);
  });

  it('keeps visitors let in across the upgrade, not across a new password', async () => {
    const old = legacyHash('snowfall');
    const upgraded = (await upgradedHash('snowfall', old)) ?? '';
    const cookie = unlockToken(SECRET, 'deck-1', old);
    expect(validUnlock(SECRET, 'deck-1', old, cookie)).toBe(true);
    expect(validUnlock(SECRET, 'deck-1', upgraded, cookie)).toBe(true);
    expect(validUnlock(SECRET, 'deck-1', await hashPassword('snowfall'), cookie)).toBe(false);
    expect(validUnlock(SECRET, 'deck-2', upgraded, cookie)).toBe(false);
  });

  it('refuses a stored hash with costs it would never choose', async () => {
    expect(await verifyPassword('x', ['scrypt', '1048576.8.1', 'AAAA', 'AAAA'].join('$'))).toBe(
      false,
    );
    expect(await verifyPassword('x', ['bcrypt', 'AAAA', 'AAAA'].join('$'))).toBe(false);
  });
});

describe('addressKey', () => {
  it('counts IPv6 by its /64, however it is written, and IPv4 as it is', () => {
    expect(addressKey('203.0.113.7')).toBe('203.0.113.7');
    expect(addressKey('unknown')).toBe('unknown');
    expect(addressKey('2001:db8:1:1::1')).toBe('2001:db8:1:1::/64');
    expect(addressKey('2001:0DB8:0001:0001:ffff:0:0:9')).toBe('2001:db8:1:1::/64');
    expect(addressKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(addressKey('fe80::1%en0')).toBe('fe80:0:0:0::/64');
    expect(addressKey('::1')).toBe('0:0:0:0::/64');
  });

  it('counts an IPv4 address on a dual-stack socket as that address', () => {
    expect(addressKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(addressKey('::ffff:cb00:7107')).toBe('203.0.113.7');
  });
});

// Tests for sealing secrets and hashing tokens, with older secrets still opening.
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  SecretError,
  isSealed,
  olderSecrets,
  sealedKeyId,
  secretBox,
  tokenHasher,
} from './secrets';

const SECRET = 'a test secret that is long enough to sign sessions';
const OLD = 'the secret this test Daymark used before, also long';

describe('secretBox', () => {
  it('seals with AES-256-GCM under a key id and opens it again', async () => {
    const box = secretBox(SECRET);
    const sealed = await box.seal('webhook-secret', 'whsec_plain');
    expect(sealed).toMatch(/^dmk1\.[0-9a-f]{8}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
    expect(sealed).not.toContain('plain');
    expect(sealedKeyId(sealed)).toBe(await box.keyId());
    expect(await box.open('webhook-secret', sealed)).toBe('whsec_plain');
    // A fresh nonce each time.
    expect(await box.seal('webhook-secret', 'whsec_plain')).not.toBe(sealed);
  });

  it('keeps purposes apart and refuses a changed value', async () => {
    const box = secretBox(SECRET);
    const sealed = await box.seal('push-auth', 'abc');
    await expect(box.open('webhook-secret', sealed)).rejects.toThrow(SecretError);
    const parts = sealed.split('.');
    const body = parts[3] ?? '';
    const flipped = [...parts.slice(0, 3), (body[0] === 'A' ? 'B' : 'A') + body.slice(1)].join('.');
    await expect(box.open('push-auth', flipped)).rejects.toThrow(SecretError);
  });

  it('reads a value stored before M42 as it is', async () => {
    const box = secretBox(SECRET);
    expect(isSealed('whsec_old')).toBe(false);
    expect(sealedKeyId('whsec_old')).toBeNull();
    expect(await box.open('webhook-secret', 'whsec_old')).toBe('whsec_old');
  });

  it('opens what an older secret sealed, and nothing sealed under an unknown one', async () => {
    const before = secretBox(OLD);
    const sealed = await before.seal('webhook-secret', 'whsec_kept');
    await expect(secretBox(SECRET).open('webhook-secret', sealed)).rejects.toThrow(SecretError);
    const after = secretBox(SECRET, [OLD]);
    expect(await after.open('webhook-secret', sealed)).toBe('whsec_kept');
    expect(sealedKeyId(await after.seal('webhook-secret', 'x'))).toBe(await after.keyId());
    expect(await after.keyId()).not.toBe(await before.keyId());
  });
});

describe('tokenHasher', () => {
  it('peppers with the secret and still knows the plain SHA-256', async () => {
    const a = await tokenHasher(SECRET)('dmk_token');
    const b = await tokenHasher(OLD)('dmk_token');
    expect(a.current).toMatch(/^h1:[0-9a-f]{64}$/);
    expect(a.current).not.toBe(b.current);
    expect(a.current).toBe((await tokenHasher(SECRET)('dmk_token')).current);
    expect(a.earlier).toEqual([createHash('sha256').update('dmk_token').digest('hex')]);
    // After a new secret, the old one's hash comes first among the earlier ones.
    const rotated = await tokenHasher(OLD, [SECRET])('dmk_token');
    expect(rotated.current).toBe(b.current);
    expect(rotated.earlier).toEqual([a.current, ...a.earlier]);
  });
});

describe('olderSecrets', () => {
  it('reads a comma-separated list, newest first', () => {
    expect(olderSecrets(undefined)).toEqual([]);
    expect(olderSecrets(' one , ,two')).toEqual(['one', 'two']);
  });
});

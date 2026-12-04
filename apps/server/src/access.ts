// Deck passwords for visitors: hashed with scrypt, checked in constant time, and remembered in a
// signed cookie per deck that stops working when the password changes.

import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  length: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

const PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const LENGTH = 32;

/** `scrypt$<salt>$<hash>`, both base64url. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password.normalize('NFKC'), salt, LENGTH, PARAMS);
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = await scryptAsync(
    password.normalize('NFKC'),
    Buffer.from(salt, 'base64url'),
    expected.length,
    PARAMS,
  );
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** The cookie that lets a visitor back into one deck; each deck has its own. */
export const unlockCookieName = (deckId: string) => `daymark.unlock.${deckId}`;

/** How long a visitor stays let in. */
export const UNLOCK_SECONDS = 60 * 60 * 24 * 30;

const sign = (secret: string, deckId: string, passwordHash: string, expires: number) =>
  createHmac('sha256', secret)
    .update(`daymark-unlock\n${deckId}\n${passwordHash}\n${String(expires)}`)
    .digest('base64url');

/**
 * `<expiry>.<signature>`, bound to the deck and its current password hash: a new password locks
 * everyone out again, and the server, not only the browser, stops honouring it after 30 days.
 */
export function unlockToken(
  secret: string,
  deckId: string,
  passwordHash: string,
  now = Date.now(),
): string {
  const expires = Math.floor(now / 1000) + UNLOCK_SECONDS;
  return `${String(expires)}.${sign(secret, deckId, passwordHash, expires)}`;
}

export function validUnlock(
  secret: string,
  deckId: string,
  passwordHash: string,
  token: string | undefined,
  now = Date.now(),
): boolean {
  const [time, signature] = token?.split('.') ?? [];
  const expires = Number(time);
  if (!signature || !Number.isInteger(expires) || expires * 1000 <= now) return false;
  const expected = Buffer.from(sign(secret, deckId, passwordHash, expires));
  const actual = Buffer.from(signature);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Counts wrong passwords per visitor and deck in memory: `limit` tries per `windowMs`. Enough to
 * stop guessing on a single server; restarts reset it.
 */
export function attemptLimiter(limit = 10, windowMs = 15 * 60 * 1000, now = () => Date.now()) {
  const seen = new Map<string, { count: number; until: number }>();
  return {
    blocked(key: string): boolean {
      const entry = seen.get(key);
      if (!entry || entry.until <= now()) return false;
      return entry.count >= limit;
    },
    fail(key: string): void {
      const t = now();
      const entry = seen.get(key);
      if (!entry || entry.until <= t) seen.set(key, { count: 1, until: t + windowMs });
      else entry.count++;
      // Keep the map small: forget old entries now and then.
      if (seen.size > 10_000) {
        for (const [k, v] of seen) if (v.until <= t) seen.delete(k);
      }
    },
    clear(key: string): void {
      seen.delete(key);
    },
  };
}

// Deck passwords for visitors: hashed with scrypt, checked in constant time, and remembered in a
// signed cookie per deck that stops working when the password changes. A hash from before 1.0 is
// still checked at its own cost and hashed again at today's on the next right password.

import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  length: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

type Params = { N: number; r: number; p: number };
const MAXMEM = 64 * 1024 * 1024;
/** What deck passwords were hashed with before 1.0 (`scrypt$<salt>$<hash>`). */
const LEGACY: Params = { N: 16384, r: 8, p: 1 };
/**
 * OWASP's scrypt cost (as N=2^17, r=8, p=1) in a quarter of the memory, so a check fits a
 * Cloudflare Worker's 128 MB: about 180 ms of CPU on a laptop (M42, M46).
 */
const CURRENT: Params = { N: 32768, r: 8, p: 3 };
const LENGTH = 32;

const paramsText = ({ N, r, p }: Params) => `${String(N)}.${String(r)}.${String(p)}`;

/** The parts of a stored hash: `scrypt$<N.r.p>$<salt>$<hash>`, or the legacy three parts. */
function parse(stored: string): { params: Params; salt: string; hash: string } | null {
  const parts = stored.split('$');
  if (parts[0] !== 'scrypt') return null;
  if (parts.length === 3) {
    const [, salt, hash] = parts;
    return salt && hash ? { params: LEGACY, salt, hash } : null;
  }
  const [, text, salt, hash] = parts;
  const [N, r, p] = (text ?? '').split('.').map(Number);
  if (parts.length !== 4 || !salt || !hash || !N || !r || !p) return null;
  // Only costs this server would choose itself: a stored row can't make a check run away.
  if (N > CURRENT.N * 4 || r > 16 || p > 16 || 128 * N * r > MAXMEM) return null;
  return { params: { N, r, p }, salt, hash };
}

/**
 * `scrypt$<N.r.p>$<salt>$<hash>`, salt and hash base64url. `salt` keeps an existing one when a
 * password is hashed again at a higher cost, so visitors' unlock cookies (bound to it) stay good.
 */
export async function hashPassword(password: string, salt?: string): Promise<string> {
  const bytes = salt ? Buffer.from(salt, 'base64url') : randomBytes(16);
  const hash = await scryptAsync(password.normalize('NFKC'), bytes, LENGTH, {
    ...CURRENT,
    maxmem: MAXMEM,
  });
  return `scrypt$${paramsText(CURRENT)}$${bytes.toString('base64url')}$${hash.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parse(stored);
  if (!parsed) return false;
  const expected = Buffer.from(parsed.hash, 'base64url');
  const actual = await scryptAsync(
    password.normalize('NFKC'),
    Buffer.from(parsed.salt, 'base64url'),
    expected.length,
    { ...parsed.params, maxmem: MAXMEM },
  );
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * The stored hash at today's cost after a right password, or `null` when it already is: the
 * caller saves it, so older decks move up on their next successful check (M46).
 */
export async function upgradedHash(password: string, stored: string): Promise<string | null> {
  const parsed = parse(stored);
  if (!parsed || paramsText(parsed.params) === paramsText(CURRENT)) return null;
  return hashPassword(password, parsed.salt);
}

/** What an unlock cookie is bound to: the password's salt, new with every new password. */
const stamp = (stored: string) => parse(stored)?.salt ?? stored;

/** The cookie that lets a visitor back into one deck; each deck has its own. */
export const unlockCookieName = (deckId: string) => `daymark.unlock.${deckId}`;

/** How long a visitor stays let in. */
export const UNLOCK_SECONDS = 60 * 60 * 24 * 30;

const sign = (secret: string, deckId: string, bound: string, expires: number) =>
  createHmac('sha256', secret)
    .update(`daymark-unlock\n${deckId}\n${bound}\n${String(expires)}`)
    .digest('base64url');

/**
 * `<expiry>.<signature>`, bound to the deck and its current password's salt: a new password
 * locks everyone out again (a hash at a higher cost keeps the salt and doesn't), and the server,
 * not only the browser, stops honouring it after 30 days.
 */
export function unlockToken(
  secret: string,
  deckId: string,
  passwordHash: string,
  now = Date.now(),
): string {
  const expires = Math.floor(now / 1000) + UNLOCK_SECONDS;
  return `${String(expires)}.${sign(secret, deckId, stamp(passwordHash), expires)}`;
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
  const actual = Buffer.from(signature);
  // Cookies from before 1.0 were bound to the whole hash; they stay good until it is upgraded.
  return [stamp(passwordHash), passwordHash].some((bound) => {
    const expected = Buffer.from(sign(secret, deckId, bound, expires));
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  });
}

/**
 * What a visitor's address is counted as in a rate limit: an IPv6 address by its /64, the smallest
 * network a provider hands out, so nobody gets fresh tries by moving within their own. Only a key:
 * Better Auth gets the address itself and cuts it the same way.
 */
export function addressKey(ip: string): string {
  const url = `http://[${ip.replace(/%.*$/, '')}]/`;
  if (!ip.includes(':') || !URL.canParse(url)) return ip;
  // The URL parser writes every form of an address the same way: lower case, `::` for the zeros.
  const [head = '', tail] = new URL(url).hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = Array<string>(8 - left.length - right.length).fill('0');
  const groups = [...left, ...zeros, ...right];
  // An IPv4 address as a dual-stack socket shows it (`::ffff:192.0.2.1`) is that IPv4 address.
  if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    return groups
      .slice(6)
      .map((g) => parseInt(g, 16))
      .flatMap((n) => [n >> 8, n & 255])
      .join('.');
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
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
    /** Takes one back, when what was counted beforehand came to nothing. */
    release(key: string): void {
      const entry = seen.get(key);
      if (entry && entry.count > 0) entry.count--;
    },
    clear(key: string): void {
      seen.delete(key);
    },
  };
}

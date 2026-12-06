// Secrets at rest (M42). What Daymark must read back (a webhook's signing secret, a browser's push
// secret) is sealed with AES-256-GCM under a key derived from DAYMARK_SECRET with HKDF-SHA-256, one
// key per purpose; what it only compares (tokens, links) is kept as an HMAC-SHA-256 keyed with a
// pepper derived the same way, so the database alone can't even test a guess. WebCrypto only:
// the same on Node and on Workers. The rules are in docs/architecture.md, Security.

import { type Db, replaceStoredSecret, storedSecrets, type StoredSecret } from '@daymark/db';

const enc = new TextEncoder();
const dec = new TextDecoder();

/** What a sealed value starts with; anything else is a value stored before M42, read as it is. */
const PREFIX = 'dmk1.';

/** What a sealed value is for: each gets its own key, and a value can't be opened as another. */
export type SecretPurpose = 'webhook-secret' | 'push-auth';

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const fromB64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

export class SecretError extends Error {}

type CryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

type Keyring = {
  /** The key id of DAYMARK_SECRET: eight hex characters, stored with every sealed value. */
  id: string;
  material: CryptoKey;
};

async function keyring(secret: string): Promise<Keyring> {
  const material = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, [
    'deriveKey',
    'deriveBits',
  ]);
  const idBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: enc.encode('daymark key id') },
    material,
    256,
  );
  return { id: hex(idBits).slice(0, 8), material };
}

const aesKey = (ring: Keyring, purpose: SecretPurpose) =>
  crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(),
      info: enc.encode(`daymark ${purpose} v1`),
    },
    ring.material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );

/** Whether a stored value is sealed (else it was stored before M42). */
export const isSealed = (value: string) => value.startsWith(PREFIX);

/** The key id a sealed value was sealed under, or null for one stored as it is. */
export const sealedKeyId = (value: string) =>
  isSealed(value) ? (value.split('.')[1] ?? '') : null;

export type SecretBox = {
  /** The current key's id. */
  keyId(): Promise<string>;
  /** Seals a value: `dmk1.<key id>.<96-bit nonce>.<ciphertext and tag>`, base64url. */
  seal(purpose: SecretPurpose, plain: string): Promise<string>;
  /** Opens a sealed value under the current or an older key; a value stored as it is comes back. */
  open(purpose: SecretPurpose, value: string): Promise<string>;
};

/**
 * Seals and opens values under DAYMARK_SECRET. `older` are secrets used before it, so values
 * sealed under them still open after a rotation (and are sealed again at the next start).
 */
export function secretBox(secret: string, older: readonly string[] = []): SecretBox {
  const rings = Promise.all([secret, ...older].map(keyring));
  return {
    keyId: async () => ((await rings)[0] as Keyring).id,
    async seal(purpose, plain) {
      const ring = (await rings)[0] as Keyring;
      const nonce = crypto.getRandomValues(new Uint8Array(12));
      const sealed = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: nonce, additionalData: enc.encode(purpose) },
        await aesKey(ring, purpose),
        enc.encode(plain),
      );
      return `${PREFIX}${ring.id}.${b64url(nonce)}.${b64url(new Uint8Array(sealed))}`;
    },
    async open(purpose, value) {
      if (!isSealed(value)) return value;
      const [, id, nonce, body] = value.split('.');
      const ring = (await rings).find((r) => r.id === id);
      if (!ring || !nonce || !body) {
        throw new SecretError('A stored secret was sealed under a key Daymark no longer has');
      }
      try {
        const plain = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: fromB64url(nonce), additionalData: enc.encode(purpose) },
          await aesKey(ring, purpose),
          fromB64url(body),
        );
        return dec.decode(plain);
      } catch {
        throw new SecretError('A stored secret couldn’t be opened');
      }
    },
  };
}

/**
 * Hashes for tokens and links Daymark only compares: HMAC-SHA-256 keyed with a pepper derived
 * from DAYMARK_SECRET (`current`). `earlier` are what the same token was stored as before: under
 * an older secret's pepper, or as the plain SHA-256 of a token stored before M42. A lookup tries
 * them after `current`, and a token found by one is stored as `current` from then on.
 */
export type TokenHasher = (token: string) => Promise<{ current: string; earlier: string[] }>;

const pepperOf = async (secret: string) => {
  const material = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(),
      info: enc.encode('daymark token pepper v1'),
    },
    material,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  );
};

export function tokenHasher(secret: string, older: readonly string[] = []): TokenHasher {
  const peppers = Promise.all([secret, ...older].map(pepperOf));
  return async (token) => {
    const bytes = enc.encode(token);
    const [macs, digest] = await Promise.all([
      peppers.then((keys) =>
        Promise.all(keys.map((key) => crypto.subtle.sign('HMAC', key, bytes))),
      ),
      crypto.subtle.digest('SHA-256', bytes),
    ]);
    // `h1:` tells a peppered hash from a plain SHA-256 (64 hex characters) in the same column.
    const [current, ...earlier] = macs.map((mac) => `h1:${hex(mac)}`);
    return { current: current ?? '', earlier: [...earlier, hex(digest)] };
  };
}

/** Older secrets from `DAYMARK_OLD_SECRETS`: a comma-separated list, newest first. */
export function olderSecrets(list: string | undefined): string[] {
  return (list ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const PURPOSE: Record<StoredSecret['kind'], SecretPurpose> = {
  webhook: 'webhook-secret',
  'push-device': 'push-auth',
  reminder: 'push-auth',
};

/**
 * The start-up pass (M42), after the migrations, on Node and on Workers alike: seals every stored
 * secret kept as it is (from before M42) and seals again those sealed under an older key. A value
 * no key opens is left as it is and counted, never logged. Running it again changes nothing.
 */
export async function sealStoredSecrets(
  db: Db,
  box: SecretBox,
): Promise<{ sealed: number; unreadable: number }> {
  const current = await box.keyId();
  let sealed = 0;
  let unreadable = 0;
  for (const stored of storedSecrets(db)) {
    if (sealedKeyId(stored.value) === current) continue;
    const purpose = PURPOSE[stored.kind];
    let plain: string;
    try {
      plain = await box.open(purpose, stored.value);
    } catch {
      unreadable++;
      continue;
    }
    replaceStoredSecret(db, stored, await box.seal(purpose, plain));
    sealed++;
  }
  return { sealed, unreadable };
}

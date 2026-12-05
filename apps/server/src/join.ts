// The sign-up form's bot guard (M35), without a CAPTCHA: a hidden field people never fill, and a
// signed time that says the form was open for at least a moment. Web Crypto, for Node and Workers.

/** A person needs longer than this to fill in a name, an email and a password. */
export const MIN_FORM_MS = 2_000;
/** A form older than this asks for a fresh one. */
export const MAX_FORM_MS = 24 * 3600 * 1000;

export type FormCheck = 'ok' | 'too-fast' | 'stale';

const encoder = new TextEncoder();

function hmacKey(secret: string) {
  return (async () => {
    const material = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, [
      'deriveKey',
    ]);
    return crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: new Uint8Array(),
        info: encoder.encode('daymark sign-up form'),
      },
      material,
      { name: 'HMAC', hash: 'SHA-256', length: 256 },
      false,
      ['sign', 'verify'],
    );
  })();
}

const toBase64Url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Makes and checks the sign-up form's signed time. */
export function joinForms(secret: string) {
  const key = hmacKey(secret);
  return {
    /** A token for a form opened at `now`. */
    async issue(now: number): Promise<string> {
      const at = String(Math.floor(now));
      const mac = await crypto.subtle.sign('HMAC', await key, encoder.encode(at));
      return `${at}.${toBase64Url(mac)}`;
    },
    /** Whether a form sent back at `now` was opened long enough ago, by this server. */
    async check(token: string | undefined, now: number): Promise<FormCheck> {
      const [at, mac] = (token ?? '').split('.');
      const signature = mac ? fromBase64Url(mac) : null;
      if (!at || !/^\d{1,15}$/.test(at) || !signature) return 'stale';
      const valid = await crypto.subtle.verify('HMAC', await key, signature, encoder.encode(at));
      if (!valid) return 'stale';
      const age = now - Number(at);
      if (age > MAX_FORM_MS || age < -60_000) return 'stale';
      return age < MIN_FORM_MS ? 'too-fast' : 'ok';
    },
  };
}

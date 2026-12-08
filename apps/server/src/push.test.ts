// Tests for web push: encryption, VAPID and sending.
import { webcrypto } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  base64url,
  encryptPush,
  fromBase64url,
  knownPushService,
  makeVapidKeys,
  sendPush,
  validVapidKeys,
  vapidAuthorization,
} from './push';

const subtle = webcrypto.subtle;
const enc = new TextEncoder();

/** A browser's side of a subscription: its key pair and auth secret. */
async function browser() {
  const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const raw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  const auth = webcrypto.getRandomValues(new Uint8Array(16));
  return { pair, target: { p256dh: base64url(raw), auth: base64url(auth) } };
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(
    await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8),
  );
}

/** What the browser does with a message (RFC 8291), written apart from the sender's code. */
async function decrypt(body: Uint8Array, pair: webcrypto.CryptoKeyPair, authB64: string) {
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
  const idlen = body[20] ?? 0;
  const asPublic = body.slice(21, 21 + idlen);
  const sealed = body.slice(21 + idlen);
  const uaPublic = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  const serverKey = await subtle.importKey(
    'raw',
    asPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const shared = new Uint8Array(
    await subtle.deriveBits({ name: 'ECDH', public: serverKey }, pair.privateKey, 256),
  );
  const info = new Uint8Array([...enc.encode('WebPush: info\0'), ...uaPublic, ...asPublic]);
  const ikm = await hkdf(fromBase64url(authB64), shared, info, 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, sealed));
  expect(rs).toBe(4096);
  expect(plain.at(-1)).toBe(2);
  return new TextDecoder().decode(plain.slice(0, -1));
}

describe('encryptPush', () => {
  it('makes a message only the subscribed browser can read', async () => {
    const { pair, target } = await browser();
    const body = await encryptPush(target, enc.encode('{"title":"A week until Mira turns 7"}'));
    expect(await decrypt(body, pair, target.auth)).toBe('{"title":"A week until Mira turns 7"}');
    const other = await browser();
    await expect(decrypt(body, other.pair, other.target.auth)).rejects.toThrow();
  });

  it('differs every time, even for the same words', async () => {
    const { target } = await browser();
    const a = await encryptPush(target, enc.encode('x'));
    const b = await encryptPush(target, enc.encode('x'));
    expect(base64url(a)).not.toBe(base64url(b));
  });
});

describe('VAPID', () => {
  it('makes keys that survive being stored as JSON', async () => {
    const keys = await makeVapidKeys();
    expect(validVapidKeys(JSON.parse(JSON.stringify(keys)))).toBe(true);
    expect(fromBase64url(keys.publicKey)).toHaveLength(65);
    expect(validVapidKeys({ publicKey: 'x' })).toBe(false);
  });

  it('signs a token for the push service’s origin that the public key verifies', async () => {
    const keys = await makeVapidKeys();
    const header = await vapidAuthorization(
      'https://fcm.googleapis.com/fcm/send/abc',
      keys,
      'mailto:admin@example.com',
      Date.parse('2027-01-01T00:00:00Z'),
    );
    const [, jwt = '', k] = /^vapid t=([^,]+), k=(.+)$/.exec(header) ?? [];
    expect(k).toBe(keys.publicKey);
    const [h = '', c = '', s = ''] = jwt.split('.');
    const claims = JSON.parse(new TextDecoder().decode(fromBase64url(c))) as Record<
      string,
      unknown
    >;
    expect(claims).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: Date.parse('2027-01-01T12:00:00Z') / 1000,
      sub: 'mailto:admin@example.com',
    });
    const pub = await subtle.importKey(
      'raw',
      fromBase64url(keys.publicKey),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    expect(
      await subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        pub,
        fromBase64url(s),
        enc.encode(`${h}.${c}`),
      ),
    ).toBe(true);
  });
});

describe('sendPush', () => {
  it('posts to known push services only, and hears when a browser is gone', async () => {
    const keys = await makeVapidKeys();
    const { target } = await browser();
    const seen: Request[] = [];
    const send = (endpoint: string, status: number) =>
      sendPush({
        fetcher: (r) => {
          seen.push(r);
          return Promise.resolve(new Response(null, { status }));
        },
        target: { ...target, endpoint },
        payload: { title: 'Hi' },
        keys,
        subject: 'https://daymark.example',
        now: Date.now(),
      });
    expect(await send('https://fcm.googleapis.com/fcm/send/a', 201)).toBe('sent');
    expect(seen[0]?.headers.get('content-encoding')).toBe('aes128gcm');
    expect(seen[0]?.headers.get('ttl')).toBe('86400');
    expect(await send('https://updates.push.services.mozilla.com/wpush/v2/a', 410)).toBe('gone');
    expect(await send('https://web.push.apple.com/a', 500)).toBe('failed');
    expect(await send('https://192.168.1.10/push', 201)).toBe('gone');
    expect(seen).toHaveLength(3);
  });

  it('knows the browsers’ push services and nothing else', () => {
    expect(knownPushService('https://fcm.googleapis.com/fcm/send/x')).toBe(true);
    expect(knownPushService('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);
    expect(knownPushService('https://api.push.apple.com/3/device/x')).toBe(true);
    expect(knownPushService('http://fcm.googleapis.com/x')).toBe(false);
    expect(knownPushService('https://fcm.googleapis.com:8443/x')).toBe(false);
    expect(knownPushService('https://evil.example/fcm.googleapis.com')).toBe(false);
    expect(knownPushService('https://localhost/x')).toBe(false);
  });
});

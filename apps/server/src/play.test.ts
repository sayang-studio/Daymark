// M52: Google Play purchases are checked by the server with a signed service account token,
// acknowledged, and refunds found later; Google itself is never called in tests.
import { beforeAll, describe, expect, it } from 'vitest';

import { parseServiceAccount, playStore, type PlayConfig } from './play';

let config: PlayConfig;
let publicKey: Awaited<ReturnType<typeof crypto.subtle.importKey>>;

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  publicKey = pair.publicKey;
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`;
  config = {
    packageName: 'dk.example.daymark',
    product: 'unlock',
    ...parseServiceAccount(JSON.stringify({ client_email: 'play@example.iam', private_key: pem })),
  };
});

const fromB64url = (s: string) =>
  Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

/** A fake Google: a token endpoint and the purchases API, recording what was asked. */
function google(purchase: Record<string, unknown> | number, voided: string[][] = []) {
  const asked: string[] = [];
  let page = 0;
  const fetcher = async (req: Request) => {
    asked.push(`${req.method} ${new URL(req.url).pathname}`);
    if (req.url.startsWith('https://oauth2.googleapis.com/token')) {
      const assertion = new URLSearchParams(await req.text()).get('assertion') ?? '';
      const [head = '', claims = '', signature = ''] = assertion.split('.');
      const ok = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        publicKey,
        fromB64url(signature),
        new TextEncoder().encode(`${head}.${claims}`),
      );
      const body = JSON.parse(new TextDecoder().decode(fromB64url(claims))) as { iss: string };
      if (!ok || body.iss !== 'play@example.iam') return new Response('no', { status: 401 });
      return Response.json({ access_token: 'access', expires_in: 3600 });
    }
    if (req.headers.get('authorization') !== 'Bearer access')
      return new Response('', { status: 401 });
    if (req.url.includes('voidedpurchases')) {
      const orders = voided[page] ?? [];
      page++;
      return Response.json({
        voidedPurchases: orders.map((orderId) => ({ orderId })),
        ...(page < voided.length ? { tokenPagination: { nextPageToken: `p${String(page)}` } } : {}),
      });
    }
    if (req.url.endsWith(':acknowledge')) return new Response(null, { status: 204 });
    if (typeof purchase === 'number') return new Response('', { status: purchase });
    return Response.json(purchase);
  };
  return { fetcher, asked };
}

describe('playStore', () => {
  it('accepts a paid purchase and acknowledges it once', async () => {
    const g = google({
      purchaseState: 0,
      acknowledgementState: 0,
      orderId: 'GPA.1',
      productId: 'unlock',
    });
    const store = playStore(config, g.fetcher);
    expect(await store.verify('tok')).toEqual({ ok: true, orderId: 'GPA.1' });
    expect(g.asked).toEqual([
      'POST /token',
      'GET /androidpublisher/v3/applications/dk.example.daymark/purchases/products/unlock/tokens/tok',
      'POST /androidpublisher/v3/applications/dk.example.daymark/purchases/products/unlock/tokens/tok:acknowledge',
    ]);
  });

  it('refuses pending, cancelled, unknown and other products', async () => {
    const check = (p: Record<string, unknown> | number) =>
      playStore(config, google(p).fetcher).verify('t');
    expect(await check({ purchaseState: 2, orderId: 'GPA.2' })).toEqual({
      ok: false,
      reason: 'pending',
    });
    expect(await check({ purchaseState: 1, orderId: 'GPA.3' })).toEqual({
      ok: false,
      reason: 'cancelled',
    });
    expect(await check(404)).toEqual({ ok: false, reason: 'unknown' });
    expect(await check({ purchaseState: 0, orderId: 'GPA.4', productId: 'other' })).toEqual({
      ok: false,
      reason: 'other-product',
    });
    await expect(check(500)).rejects.toThrow('Google Play answered 500');
  });

  it('lists refunded orders across pages, with one token', async () => {
    const g = google(404, [['GPA.1'], ['GPA.2', 'GPA.3']]);
    const store = playStore(config, g.fetcher);
    expect(await store.voided(0)).toEqual(['GPA.1', 'GPA.2', 'GPA.3']);
    expect(g.asked.filter((a) => a.endsWith('/token'))).toHaveLength(1);
  });

  it('says what is wrong with a service account key', () => {
    expect(() => parseServiceAccount('{')).toThrow('JSON key');
    expect(() => parseServiceAccount('{"client_email":"x"}')).toThrow('private_key');
  });
});

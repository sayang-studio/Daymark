// Google Play purchases of the unlock (M52): the server, not the app, asks Google whether a
// purchase token was paid, acknowledges it, and later finds refunds. Only fetch and WebCrypto, so
// it runs on Node and Workers alike; nothing is called unless a service account is configured.
import type { Fetcher } from './webhooks';

export type PlayConfig = {
  /** The app's package name, such as `dk.fobr.daymark`. */
  packageName: string;
  /** The one-time product's id in Play Console. */
  product: string;
  /** The service account's `client_email` and `private_key` (PEM, PKCS #8). */
  clientEmail: string;
  privateKey: string;
};

export type PlayCheck =
  | { ok: true; orderId: string }
  | { ok: false; reason: 'pending' | 'cancelled' | 'unknown' | 'other-product' };

export type PlayStore = {
  product: string;
  /** The app's page on Google Play, for the landing page's button. */
  listing: string;
  /** Whether a purchase token is a paid purchase of the product; acknowledges it if so. */
  verify: (token: string) => Promise<PlayCheck>;
  /** Order ids refunded or charged back since `since` (milliseconds). */
  voided: (since: number) => Promise<string[]>;
};

const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';

function b64url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

type SigningKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

async function signingKey(pem: string): Promise<SigningKey> {
  const body = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0));
  return crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

/** Reads `DAYMARK_PLAY_SERVICE_ACCOUNT`, the JSON key Google Cloud gives a service account. */
export function parseServiceAccount(json: string): { clientEmail: string; privateKey: string } {
  let parsed: { client_email?: unknown; private_key?: unknown } | null;
  try {
    parsed = JSON.parse(json) as typeof parsed;
  } catch {
    throw new Error('DAYMARK_PLAY_SERVICE_ACCOUNT must be the service account’s JSON key');
  }
  if (typeof parsed?.client_email !== 'string' || typeof parsed.private_key !== 'string') {
    throw new Error('DAYMARK_PLAY_SERVICE_ACCOUNT needs client_email and private_key');
  }
  return { clientEmail: parsed.client_email, privateKey: parsed.private_key };
}

export function playStore(
  config: PlayConfig,
  fetcher: Fetcher,
  now: () => number = Date.now,
): PlayStore {
  let cached: { token: string; until: number } | null = null;

  async function accessToken(): Promise<string> {
    if (cached && cached.until > now() + 60_000) return cached.token;
    const iat = Math.floor(now() / 1000);
    const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = b64url(
      JSON.stringify({
        iss: config.clientEmail,
        scope: SCOPE,
        aud: TOKEN_URL,
        iat,
        exp: iat + 3600,
      }),
    );
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      await signingKey(config.privateKey),
      new TextEncoder().encode(`${head}.${claims}`),
    );
    const res = await fetcher(
      new Request(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: `${head}.${claims}.${b64url(new Uint8Array(signature))}`,
        }).toString(),
      }),
    );
    if (!res.ok) throw new Error(`Google refused the service account (${String(res.status)})`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    cached = { token: body.access_token, until: now() + body.expires_in * 1000 };
    return body.access_token;
  }

  const call = async (path: string, init: { method?: string; body?: string } = {}) =>
    fetcher(
      new Request(`${API}/${encodeURIComponent(config.packageName)}${path}`, {
        method: init.method ?? 'GET',
        headers: {
          authorization: `Bearer ${await accessToken()}`,
          ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(init.body !== undefined ? { body: init.body } : {}),
      }),
    );

  return {
    product: config.product,
    listing: `https://play.google.com/store/apps/details?id=${encodeURIComponent(config.packageName)}`,
    async verify(token) {
      const at = `/purchases/products/${encodeURIComponent(config.product)}/tokens/${encodeURIComponent(token)}`;
      const res = await call(at);
      // Google answers 400 or 404 for a token it doesn't know, or one for another product.
      if (res.status === 400 || res.status === 404) return { ok: false, reason: 'unknown' };
      if (!res.ok) throw new Error(`Google Play answered ${String(res.status)}`);
      const purchase = (await res.json()) as {
        purchaseState?: number;
        acknowledgementState?: number;
        orderId?: string;
        productId?: string;
      };
      if (purchase.productId && purchase.productId !== config.product) {
        return { ok: false, reason: 'other-product' };
      }
      if (purchase.purchaseState === 2) return { ok: false, reason: 'pending' };
      if (purchase.purchaseState !== 0 || !purchase.orderId) {
        return { ok: false, reason: 'cancelled' };
      }
      // Google refunds a purchase nobody acknowledges within three days.
      if (purchase.acknowledgementState !== 1) {
        const ack = await call(`${at}:acknowledge`, { method: 'POST', body: '{}' });
        if (!ack.ok) {
          throw new Error(`Google Play refused the acknowledgement (${String(ack.status)})`);
        }
      }
      return { ok: true, orderId: purchase.orderId };
    },
    async voided(since) {
      const orders: string[] = [];
      let page: string | undefined;
      do {
        const query = new URLSearchParams({ startTime: String(since), type: '0' });
        if (page) query.set('token', page);
        const res = await call(`/purchases/voidedpurchases?${query.toString()}`);
        if (!res.ok) throw new Error(`Google Play answered ${String(res.status)}`);
        const body = (await res.json()) as {
          voidedPurchases?: { orderId?: string }[];
          tokenPagination?: { nextPageToken?: string };
        };
        for (const v of body.voidedPurchases ?? []) if (v.orderId) orders.push(v.orderId);
        page = body.tokenPagination?.nextPageToken;
      } while (page);
      return orders;
    },
  };
}

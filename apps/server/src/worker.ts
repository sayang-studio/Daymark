// Daymark on Cloudflare Workers: the optional second target (docs/self-hosting.md#cloudflare).
// Static files come from the assets binding before this runs. Everything else goes to one
// Durable Object, which keeps the SQLite database and runs the same Hono app as Node, so the
// queries, sessions and rate limits behave as on one server.
import { openDurableDatabase } from '@daymark/db/durable';
import { fontFile, r2Store, woffFaces, type R2BucketLike } from '@daymark/storage';
import { DurableObject } from 'cloudflare:workers';

import { createApp } from './app';
import { createAuth, ensureOwner } from './auth';
import {
  imagesCardRenderer,
  imagesIconRenderer,
  imagesPreparer,
  type ImagesBinding,
} from './cf-images';
import { loadConfig } from './config';
import { DEFAULT_ASSETS } from './pages';

type Env = {
  DAYMARK: DurableObjectNamespace;
  MEDIA: R2BucketLike;
  IMAGES: ImagesBinding;
  ASSETS: Fetcher;
} & Record<string, unknown>;

/** The environment's text variables (`vars` and secrets), without the bindings. */
function variables(env: Env): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

/** The built page files the app renders with: read once, from the assets binding. */
async function readAssets(env: Env, baseUrl: URL) {
  const asset = async (path: string) => {
    const res = await env.ASSETS.fetch(new URL(path, baseUrl));
    return res.ok ? res.text() : undefined;
  };
  const [manifest, adminIndex] = await Promise.all([
    asset('/assets/manifest.json'),
    asset('/app/'),
  ]);
  return {
    assets: {
      ...DEFAULT_ASSETS,
      ...(manifest ? (JSON.parse(manifest) as { deckScript: string }) : {}),
    },
    adminIndex,
  };
}

async function start(ctx: DurableObjectState, env: Env) {
  const config = loadConfig(variables(env));
  if (config.backup) {
    // The Durable Object keeps 30 days of point-in-time recovery itself (docs/self-hosting.md).
    console.warn('DAYMARK_BACKUP_* is for the Node server; on Cloudflare it is ignored.');
  }
  const db = await openDurableDatabase(ctx.storage);
  // Without DAYMARK_SECRET, make one once and keep it beside the database.
  let secret = config.secret ?? (await ctx.storage.get<string>('secret'));
  if (!secret) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    secret = btoa(String.fromCharCode(...bytes));
    await ctx.storage.put('secret', secret);
  }
  const auth = createAuth({ db, baseUrl: config.baseUrl, secret, mode: config.mode });
  await ensureOwner(auth, db, config.owner);
  const files = await readAssets(env, config.baseUrl);
  return createApp({
    db,
    auth,
    baseUrl: config.baseUrl,
    mode: config.mode,
    clientIp: (c) => c.req.header('cf-connecting-ip') ?? 'unknown',
    assets: files.assets,
    store: r2Store(env.MEDIA),
    prepareImage: imagesPreparer(env.IMAGES),
    // Cards are measured with the WOFF files and drawn by the binding with the WOFF2 ones, which
    // Cloudflare fetches from the public address.
    renderCard: imagesCardRenderer(
      env.IMAGES,
      woffFaces(async (file) => {
        const res = await env.ASSETS.fetch(new URL(`/fonts/${file}`, config.baseUrl));
        return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
      }),
      (face) => new URL(`/fonts/${fontFile(face, 'latin')}2`, config.baseUrl).href,
    ),
    renderIcon: imagesIconRenderer(env.IMAGES),
    secret,
    ...(files.adminIndex ? { adminIndex: files.adminIndex } : {}),
  });
}

export class Daymark extends DurableObject<Env> {
  #app: ReturnType<typeof start> | null = null;

  // Requests wait on one start: migrations, the owner and the page files. Not inside
  // blockConcurrencyWhile, where reading the assets binding never finishes. A failed start is
  // tried again by the next request rather than kept.
  override async fetch(request: Request): Promise<Response> {
    this.#app ??= start(this.ctx, this.env).catch((error: unknown) => {
      this.#app = null;
      throw error;
    });
    return (await this.#app).fetch(request);
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return env.DAYMARK.get(env.DAYMARK.idFromName('daymark')).fetch(request);
  },
};

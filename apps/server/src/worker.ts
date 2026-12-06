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
  imagesPhotoCutter,
  imagesPreparer,
  type ImagesBinding,
} from './cf-images';
import { emailSendingMailer, type EmailBinding } from './cf-mail';
import { mediaPreparer, type MediaBinding } from './cf-media';
import { loadConfig } from './config';
import { logError } from './log';
import { DEFAULT_ASSETS } from './pages';
import { withRange } from './ranges';
import { sealStoredSecrets, secretBox } from './secrets';
import { makeVapidKeys, validVapidKeys } from './push';
import { sweepUploads } from './media';
import { nextSummaryAt, sendReportSummaries } from './moderation';
import { nextReminderAt, sendDueReminders } from './reminders';
import { nextWebhookAt, sendDueWebhooks } from './webhooks';

type Env = {
  DAYMARK: DurableObjectNamespace;
  MEDIA: R2BucketLike;
  IMAGES: ImagesBinding;
  /** The Media Transformations binding, when wrangler.jsonc adds it: video backgrounds (M27). */
  VIDEO?: MediaBinding;
  /**
   * Cloudflare Email Sending (M38), when wrangler.jsonc adds the `send_email` binding and
   * DAYMARK_MAIL_FROM names a sender on a domain onboarded there: password links, reminders and
   * the admins' report summary. Without it, the Worker sends no mail.
   */
  EMAIL?: EmailBinding;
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
  const made = await ctx.storage.get<string>('secret');
  let secret = config.secret ?? made;
  if (!secret) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    secret = btoa(String.fromCharCode(...bytes));
    await ctx.storage.put('secret', secret);
  }
  // Webhook and push secrets are sealed at rest (M42). A secret made here before DAYMARK_SECRET
  // was set still opens what it sealed, as the oldest of the older ones.
  const older = [...config.oldSecrets, ...(made && made !== secret ? [made] : [])];
  const box = secretBox(secret, older);
  const sealing = await sealStoredSecrets(db, box);
  if (sealing.unreadable > 0) {
    console.warn(
      `${String(sealing.unreadable)} stored secrets were sealed under a secret Daymark no longer has: add it to DAYMARK_OLD_SECRETS.`,
    );
  }
  // Web push keys (M24), made once and kept beside the secret.
  let vapid = await ctx.storage.get<unknown>('vapid');
  if (!validVapidKeys(vapid)) {
    vapid = await makeVapidKeys();
    await ctx.storage.put('vapid', vapid);
  }
  // Google, Facebook and GitHub work here as on Node (M35); with the EMAIL binding (M38), so do
  // confirmed sign-up and sign-in links.
  const mailer =
    env.EMAIL && config.mailFrom ? emailSendingMailer(env.EMAIL, config.mailFrom) : null;
  if (env.EMAIL && !config.mailFrom) {
    console.warn(
      'The EMAIL binding needs DAYMARK_MAIL_FROM, a sender on your domain: no mail is sent.',
    );
  }
  const auth = createAuth({
    db,
    baseUrl: config.baseUrl,
    secret,
    mode: config.mode,
    mailer,
    providers: config.providers,
  });
  await ensureOwner(auth, db, config.owner);
  const files = await readAssets(env, config.baseUrl);
  const faces = woffFaces(async (file) => {
    const res = await env.ASSETS.fetch(new URL(`/fonts/${file}`, config.baseUrl));
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  });
  const store = r2Store(env.MEDIA);
  const app = createApp({
    db,
    auth,
    baseUrl: config.baseUrl,
    mode: config.mode,
    clientIp: (c) => c.req.header('cf-connecting-ip') ?? 'unknown',
    assets: files.assets,
    store,
    prepareImage: imagesPreparer(env.IMAGES),
    prepareVideo: env.VIDEO && config.ffmpeg ? mediaPreparer(env.VIDEO) : null,
    // Cards are measured with the WOFF files and drawn by the binding with the WOFF2 ones, which
    // Cloudflare fetches from the public address.
    renderCard: imagesCardRenderer(
      env.IMAGES,
      faces,
      (face) => new URL(`/fonts/${fontFile(face, 'latin')}2`, config.baseUrl).href,
    ),
    faces,
    photoKeys: config.photos,
    providers: config.providers,
    contactEmail: config.contactEmail,
    renderIcon: imagesIconRenderer(env.IMAGES),
    cutPhoto: imagesPhotoCutter(env.IMAGES),
    secret,
    oldSecrets: older,
    secretBox: box,
    vapid,
    mailer,
    ...(files.adminIndex ? { adminIndex: files.adminIndex } : {}),
  });
  return {
    app,
    db,
    baseUrl: config.baseUrl,
    vapid,
    secret,
    box,
    subject: config.pushSubject,
    mailer,
    store,
  };
}

/** The uploads nothing shows are swept once a day (M46). */
const SWEEP_EVERY = 24 * 3600_000;

/** A minute: soon after a change, the alarm looks for moments the change made due. */
const SOON = 60_000;

export class Daymark extends DurableObject<Env> {
  #app: ReturnType<typeof start> | null = null;

  #started() {
    this.#app ??= start(this.ctx, this.env).catch((error: unknown) => {
      this.#app = null;
      throw error;
    });
    return this.#app;
  }

  // Requests wait on one start: migrations, the owner and the page files. Not inside
  // blockConcurrencyWhile, where reading the assets binding never finishes. A failed start is
  // tried again by the next request rather than kept.
  override async fetch(request: Request): Promise<Response> {
    const started = await this.#started();
    const { app } = started;
    const response = await app.fetch(request);
    // A change may add, move or remove a moment, or a webhook: look again soon.
    if (request.method !== 'GET' && request.method !== 'HEAD' && response.ok) {
      // The write has happened: a failure to set the alarm mustn't turn it into an error.
      await this.#schedule(started, Date.now() + SOON).catch((err: unknown) => {
        logError('Couldn’t set the alarm', err);
      });
    }
    return response;
  }

  // Webhooks (M29) and reminders (M24): the alarm wakes the object when the next moment of a
  // deck with a webhook or the next reminder is due, sends them, and sets itself again.
  override async alarm(): Promise<void> {
    const { db, baseUrl, vapid, secret, box, subject, mailer, store } = await this.#started();
    try {
      // Plain `fetch`: a Worker can't reach a private network, so the name check in
      // `webhookTargetProblem` is all a local address needs here.
      const fetcher = (r: Request) => fetch(r);
      const now = Date.now();
      await sendDueWebhooks({ db, baseUrl, now, fetcher, box }).catch((error: unknown) => {
        logError('Webhooks', error);
      });
      // Reminders (M24) go by mail too when Email Sending is bound (M38).
      await sendDueReminders({
        db,
        baseUrl,
        now,
        fetcher,
        mailer,
        vapid,
        secret,
        box,
        subject,
      }).catch((error: unknown) => {
        logError('Reminders', error);
      });
      await sendReportSummaries({ db, mailer, baseUrl, now }).catch((error: unknown) => {
        logError('Report summaries', error);
      });
      const swept = (await this.ctx.storage.get<number>('sweptAt')) ?? 0;
      if (swept + SWEEP_EVERY <= now) {
        // Marked only once it worked: a failed sweep tries again at the next alarm.
        await sweepUploads(db, store, now).then(
          () => this.ctx.storage.put('sweptAt', now),
          (error: unknown) => {
            logError('Upload sweep', error);
          },
        );
      }
    } finally {
      await this.#schedule({ db, mailer }, null);
    }
  }

  async #schedule(
    { db, mailer }: Pick<Awaited<ReturnType<typeof start>>, 'db' | 'mailer'>,
    soon: number | null,
  ) {
    const t = Date.now();
    const next = Math.min(
      nextWebhookAt(db, t) ?? Infinity,
      nextReminderAt(db, t) ?? Infinity,
      // The admins' daily summary (M38); with no mail there is none to wake for.
      (mailer ? nextSummaryAt(db) : null) ?? Infinity,
      // A sweep that failed tries again an hour on, never in a tight loop.
      Math.max(((await this.ctx.storage.get<number>('sweptAt')) ?? t) + SWEEP_EVERY, t + 3600_000),
    );
    const at = Math.min(next, soon ?? Infinity);
    if (at === Infinity) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(at);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // The landing page's video, which wrangler.jsonc sends here first: assets ignore `Range`.
    if (new URL(request.url).pathname.startsWith('/assets/landing/video/')) {
      return withRange(
        await env.ASSETS.fetch(request),
        request.headers.get('Range'),
        request.method,
      );
    }
    return env.DAYMARK.get(env.DAYMARK.idFromName('daymark')).fetch(request);
  },
};

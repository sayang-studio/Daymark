// Daymark on Cloudflare Workers: the optional second target (docs/self-hosting.md#cloudflare).
// Static files come from the assets binding before this runs. Everything else goes to one
// Durable Object, which keeps the SQLite database and runs the same Hono app as Node, so the
// queries, sessions and rate limits behave as on one server.
import { libraryHasKey, sweepUnconfirmed, uploadKeysInUse, type Db } from '@daymark/db';
import { openDurableDatabase } from '@daymark/db/durable';
import { r2Store, woffFaces, type ObjectStore, type R2BucketLike } from '@daymark/storage';
import { DurableObject } from 'cloudflare:workers';

import { createApp } from './app';
import { backups, type BackupControl, type BackupRecord, type RestoreRecord } from './backup-api';
import { KEEP_DAYS, runCloudBackup, writeDump, type SqlRun } from './cf-backup';
import { playStore } from './play';
import { REFUNDS_EVERY, checkRefunds } from './unlock-api';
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
import { checkedConfig, startProblem } from './start-problem';
import { makeVapidKeys, validVapidKeys } from './push';
import { sweepUploads } from './media';
import { nextSummaryAt, sendReportSummaries } from './moderation';
import { nextReminderAt, sendDueReminders } from './reminders';
import { nextWebhookAt, sendDueWebhooks } from './webhooks';

type Env = {
  DAYMARK: DurableObjectNamespace;
  MEDIA: R2BucketLike;
  /** The second bucket backups go to (M54); without it, the Worker makes none. */
  BACKUP?: R2BucketLike;
  IMAGES: ImagesBinding;
  /** The Media Transformations binding, when cloudflare.config.ts adds it: video backgrounds (M27). */
  VIDEO?: MediaBinding;
  /**
   * Cloudflare Email Sending (M38), when cloudflare.config.ts adds the `EMAIL` binding and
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

/** The SQL of the object's own database, for the nightly dump. */
function sqlOf(ctx: DurableObjectState): SqlRun {
  const sql = (
    ctx.storage as unknown as {
      sql: { exec(query: string): { columnNames: string[]; raw(): Iterable<unknown[]> } };
    }
  ).sql;
  return (query) => {
    const cursor = sql.exec(query);
    return { columns: cursor.columnNames, rows: cursor.raw() };
  };
}

/** Backups to the BACKUP bucket (M54), recorded in the object's storage; `null` without one. */
function cloudBackups(
  ctx: DurableObjectState,
  env: Env,
  db: Db,
  store: ObjectStore,
  undoable: Undoable,
): BackupControl | null {
  if (!env.BACKUP) return null;
  const target = r2Store(env.BACKUP);
  return {
    kind: 'cloudflare',
    keepDays: KEEP_DAYS,
    restoreDays: KEEP_DAYS,
    perform: async () => {
      const done = await runCloudBackup({
        run: sqlOf(ctx),
        log: (line) => console.log(line),
        media: store,
        target,
        now: Date.now(),
        inUse: (folders) => {
          const used = uploadKeysInUse(
            db,
            folders.filter((f) => f.startsWith('uploads/')),
          );
          for (const f of folders)
            if (f.startsWith('library/') && libraryHasKey(db, f)) used.add(f);
          return used;
        },
      });
      return {
        databaseBytes: done.database.bytes,
        photographs: done.photographs,
        copied: done.copied,
        restored: done.restored,
        pending: done.pending,
      };
    },
    load: async () =>
      (await ctx.storage.get<{ last: BackupRecord | null; lastGood: number | null }>('backup')) ?? {
        last: null,
        lastGood: null,
      },
    save: (state) => ctx.storage.put('backup', state),
    restore: undoable.restore,
    undo: undoable.undo,
    lastRestore: async () => {
      const saved = await target.get(UNDO);
      if (!saved) return null;
      const { madeAt, to } = JSON.parse(new TextDecoder().decode(saved.body)) as RestoreRecord;
      return Date.now() - madeAt < KEEP_DAYS * 86_400_000 ? { madeAt, to } : null;
    },
    now: Date.now,
  };
}

/** Going back to an earlier time and undoing it, which the object itself does. */
type Undoable = { restore: (at: number) => Promise<void>; undo: () => Promise<boolean> };

async function start(ctx: DurableObjectState, env: Env, undoable: Undoable) {
  const config = checkedConfig(() => loadConfig(variables(env)));
  if (config.backup) {
    // The Worker backs up to its BACKUP bucket instead (docs/self-hosting.md).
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
    // Only a file that isn't there is remembered as missing.
    if (!res.ok && res.status !== 404) throw new Error(`Font ${file}: ${String(res.status)}`);
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  });
  const store = r2Store(env.MEDIA);
  const play = config.play ? playStore(config.play, (r) => fetch(r)) : null;
  const backup = backups(cloudBackups(ctx, env, db, store, undoable));
  if (!env.BACKUP) console.warn('No BACKUP bucket is bound: this Daymark makes no backups.');
  const app = createApp({
    backups: backup,
    play,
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
      (file) => new URL(`/fonts/${file}2`, config.baseUrl).href,
    ),
    faces,
    photoKeys: config.photos,
    providers: config.providers,
    contactEmail: config.contactEmail,
    appLinks: config.appLinks,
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
    backup,
    play,
  };
}

/** The uploads nothing shows are swept once a day (M46). */
const SWEEP_EVERY = 24 * 3600_000;

/** Backups run once a day (M54), like the sweep. */
const BACKUP_EVERY = 24 * 3600_000;
/** The last going back to an earlier time, kept in the backup bucket: the object's own is rolled back. */
const UNDO = 'state/undo.json';

/**
 * When the next backup is due: at once with none yet, soon while photographs wait to be copied,
 * else a day after the last, whether it worked or not (Back up now is for sooner).
 */
function backupDueAt(last: BackupRecord | null | undefined): number {
  if (!last) return 0;
  if (last.ok && last.pending) return last.at + 10 * 60_000;
  return last.at + BACKUP_EVERY;
}

/** A minute: soon after a change, the alarm looks for moments the change made due. */
const SOON = 60_000;

export class Daymark extends DurableObject<Env> {
  #app: ReturnType<typeof start> | null = null;
  /** Set by a restore: the next alarm ends the object, so it starts again at the bookmark. */
  #restarting = false;

  #started() {
    this.#app ??= start(this.ctx, this.env, {
      restore: (at) => this.#restore(at),
      undo: () => this.#undo(),
    }).catch((error: unknown) => {
      this.#app = null;
      throw error;
    });
    return this.#app;
  }

  // Requests wait on one start: migrations, the owner and the page files. Not inside
  // blockConcurrencyWhile, where reading the assets binding never finishes. A failed start is
  // tried again by the next request rather than kept.
  override async fetch(request: Request): Promise<Response> {
    let started: Awaited<ReturnType<typeof start>>;
    try {
      started = await this.#started();
    } catch (error) {
      logError('Daymark couldn’t start', error);
      return startProblem(error);
    }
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
    if (this.#restarting) {
      this.ctx.abort('Restoring an earlier time');
      return;
    }
    const { db, baseUrl, vapid, secret, box, subject, mailer, store, backup, play } =
      await this.#started();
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
        try {
          sweepUnconfirmed(db, now);
        } catch (error) {
          logError('Sign-up sweep', error);
        }
        // Marked only once it worked: a failed sweep tries again at the next alarm.
        await sweepUploads(db, store, now).then(
          () => this.ctx.storage.put('sweptAt', now),
          (error: unknown) => {
            logError('Upload sweep', error);
          },
        );
      }
      const refundsAt = (await this.ctx.storage.get<number>('refundsAt')) ?? 0;
      if (play && refundsAt + REFUNDS_EVERY <= now) {
        // A failed check waits as long as a good one: Google isn't asked in a tight loop.
        await checkRefunds(db, play, now).catch((error: unknown) => {
          logError('Refunds', error);
        });
        await this.ctx.storage.put('refundsAt', now);
      }
      if (backup.control && backupDueAt((await backup.status()).last) <= now) {
        const done = await backup.run();
        if (!done.ok) logError('Backup', done.error);
      }
    } finally {
      await this.#schedule({ db, mailer }, null);
    }
  }

  // Point-in-time recovery (M54): the bookmark takes effect when the object next starts, which
  // an alarm a moment later forces, after this request has had its answer.
  // Before it, a dump of the database as it is goes to the backup bucket, and the bookmark that
  // undoes it is kept there too: the object's own storage goes back with everything else.
  async #restore(at: number) {
    const backup = this.env.BACKUP ? r2Store(this.env.BACKUP) : null;
    if (backup) await writeDump(sqlOf(this.ctx), backup, Date.now());
    await this.#goTo(await this.ctx.storage.getBookmarkForTime(at), at);
  }

  async #undo(): Promise<boolean> {
    const backup = this.env.BACKUP ? r2Store(this.env.BACKUP) : null;
    const saved = backup ? await backup.get(UNDO) : null;
    if (!saved) return false;
    const { bookmark, madeAt } = JSON.parse(new TextDecoder().decode(saved.body)) as {
      bookmark: string;
      madeAt: number;
    };
    await this.#goTo(bookmark, madeAt);
    return true;
  }

  /** Restores the bookmark at the next start, which an alarm forces a few seconds on. */
  async #goTo(bookmark: string, to: number) {
    const undo = await this.ctx.storage.onNextSessionRestoreBookmark(bookmark);
    this.#restarting = true;
    try {
      if (this.env.BACKUP) {
        const record = { bookmark: undo, madeAt: Date.now(), to };
        await r2Store(this.env.BACKUP).put(
          UNDO,
          new TextEncoder().encode(JSON.stringify(record)),
          'application/json',
        );
      }
    } finally {
      // Whatever happens, the object must start again for the restore to be what everyone sees.
      await this.ctx.storage.setAlarm(Date.now() + 3000);
    }
  }

  async #schedule(
    { db, mailer }: Pick<Awaited<ReturnType<typeof start>>, 'db' | 'mailer'>,
    soon: number | null,
  ) {
    // A restore's alarm must stay as it is: it is what starts the object again.
    if (this.#restarting) return;
    const t = Date.now();
    const next = Math.min(
      nextWebhookAt(db, t) ?? Infinity,
      nextReminderAt(db, t) ?? Infinity,
      // The admins' daily summary (M38); with no mail there is none to wake for.
      (mailer ? nextSummaryAt(db) : null) ?? Infinity,
      // A sweep that failed tries again an hour on, never in a tight loop.
      Math.max(((await this.ctx.storage.get<number>('sweptAt')) ?? t) + SWEEP_EVERY, t + 3600_000),
      // Refunds of the unlock (M52), where Google Play purchases are checked.
      this.env.DAYMARK_PLAY_SERVICE_ACCOUNT && this.env.DAYMARK_PLAY_PACKAGE
        ? Math.max(
            ((await this.ctx.storage.get<number>('refundsAt')) ?? 0) + REFUNDS_EVERY,
            t + 3600_000,
          )
        : Infinity,
      this.env.BACKUP
        ? Math.max(
            backupDueAt(
              (await this.ctx.storage.get<{ last: BackupRecord | null }>('backup'))?.last,
            ),
            t + 60_000,
          )
        : Infinity,
    );
    const at = Math.min(next, soon ?? Infinity);
    if (at === Infinity) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(at);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // The landing page's video, which cloudflare.config.ts sends here first: assets ignore `Range`.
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

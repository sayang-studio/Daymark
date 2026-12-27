// Runs Daymark on Node: opens the database and storage, then serves the app.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sweepUnconfirmed } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { StorageRefused, folderStore, s3Store, woffFaces } from '@daymark/storage';
import { ffmpegPreparer, findFfmpeg } from '@daymark/storage/ffmpeg';
import {
  prepareImage,
  sharpCardRenderer,
  sharpIconRenderer,
  sharpPhotoCutter,
} from '@daymark/storage/sharp';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';

import { createApp } from './app';
import { createAuth, ensureOwner, loadSecret, madeSecret } from './auth';
import { isCommand, runCommand } from './cli';
import { runBackup, scheduleBackups, type BackupResult } from './backup';
import { backups, type BackupRecord } from './backup-api';
import { playStore } from './play';
import { REFUNDS_EVERY, checkRefunds } from './unlock-api';
import { loadConfig } from './config';
import { logError } from './log';
import { sealStoredSecrets, secretBox } from './secrets';
import { DEFAULT_ASSETS } from './pages';
import { smtpMailer } from './smtp';
import { updateChecker } from './update';
import { sendDueReminders } from './reminders';
import { sweepUploads } from './media';
import { sendReportSummaries } from './moderation';
import { loadVapidKeys } from './vapid-node';
import { pinnedFetcher } from './webhook-node';
import { sendDueWebhooks } from './webhooks';

const config = loadConfig(process.env);
// The build puts the migrations and the browser files next to the bundle.
const here = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = join(here, 'drizzle');
const publicDir = join(here, 'public');
const manifest = join(publicDir, 'assets', 'manifest.json');
const assets = {
  ...DEFAULT_ASSETS,
  ...(existsSync(manifest)
    ? (JSON.parse(readFileSync(manifest, 'utf8')) as { deckScript: string })
    : {}),
};
const adminHtml = join(publicDir, 'app', 'index.html');
const adminIndex = existsSync(adminHtml) ? readFileSync(adminHtml, 'utf8') : undefined;
const { db, close, serialize } = openDatabase({ path: config.databasePath, migrationsFolder });

// `node dist/main.js reset-password <email>` and the like run one command and stop (M46).
if (isCommand(process.argv[2])) {
  const code = await runCommand(process.argv.slice(2), db, (line) => console.log(line), new Date());
  close();
  process.exit(code);
}

const secret = loadSecret(config.dataDir, config.secret);
// Webhook and push secrets are sealed at rest (M42): seal any stored before, or under an older key.
// A secret Daymark made before DAYMARK_SECRET was set still opens what it sealed, as on Workers.
const made = madeSecret(config.dataDir, secret);
const oldSecrets = [...config.oldSecrets, ...(made ? [made] : [])];
const box = secretBox(secret, oldSecrets);
const sealing = await sealStoredSecrets(db, box);
if (sealing.sealed > 0) console.log(`Sealed ${String(sealing.sealed)} stored secrets.`);
if (sealing.unreadable > 0) {
  console.warn(
    `${String(sealing.unreadable)} stored secrets were sealed under a secret Daymark no longer has: add it to DAYMARK_OLD_SECRETS.`,
  );
}
const vapid = await loadVapidKeys(config.dataDir);
const mailer = config.smtp ? smtpMailer(config.smtp) : null;
const auth = createAuth({
  db,
  baseUrl: config.baseUrl,
  secret,
  mode: config.mode,
  mailer,
  providers: config.providers,
});
if (await ensureOwner(auth, db, config.owner)) {
  console.log(`Created the owner account for ${config.owner?.email ?? ''}.`);
}
const store =
  config.storage.kind === 's3' ? s3Store(config.storage) : folderStore(config.storage.dir);
// Link preview cards and e-ink pictures set their words in the deck's fonts, read from the WOFF
// files the build copies beside the browser's WOFF2 ones.
const faces = woffFaces((file) =>
  readFile(join(publicDir, 'fonts', file)).then(
    (bytes) => new Uint8Array(bytes),
    () => null,
  ),
);
const renderCard = sharpCardRenderer(faces);
// Video backgrounds (M27) need ffmpeg; the Docker image has it, a bare install may not.
const ffmpeg = config.ffmpeg ? await findFfmpeg(config.ffmpeg) : null;
if (config.ffmpeg && !ffmpeg) {
  console.log(`No ffmpeg found at ${config.ffmpeg}: video backgrounds are switched off.`);
}
const webhookFetcher = pinnedFetcher();
// Nightly backups, when a backup bucket is configured; admins see the last and can run one (M54).
const backup = config.backup;
let written: BackupResult | null = null;
// Kept beside the database, so Settings → Backups still knows the last one after a restart.
const recordFile = join(config.dataDir, 'backup-status.json');
let record: { last: BackupRecord | null; lastGood: number | null } = { last: null, lastGood: null };
try {
  record = JSON.parse(readFileSync(recordFile, 'utf8')) as typeof record;
} catch {
  // None yet.
}
const nodeBackups = backups(
  backup
    ? {
        kind: 'node',
        keepDays: backup.keep,
        restoreDays: null,
        perform: async () => {
          written = await runBackup({
            snapshot: serialize,
            media: store,
            target: s3Store(backup),
            prefix: backup.prefix,
            keep: backup.keep,
            now: Date.now(),
            release: config.release,
          });
          return { photographs: written.files };
        },
        load: () => Promise.resolve(record),
        save: (state) => {
          record = state;
          writeFileSync(recordFile, JSON.stringify(state));
          return Promise.resolve();
        },
        restore: null,
        undo: null,
        lastRestore: () => Promise.resolve(null),
        now: Date.now,
      }
    : null,
);

// Google Play purchases of the unlock (M52), and refunds looked for a few times a day.
const play = config.play ? playStore(config.play, (r) => fetch(r)) : null;
if (play) {
  const refundCheck = () => {
    checkRefunds(db, play, Date.now()).catch((error: unknown) => {
      logError('Refunds', error);
    });
  };
  // Once soon after starting, so restarts don't put it off, then every few hours.
  setTimeout(refundCheck, 60_000).unref();
  setInterval(refundCheck, REFUNDS_EVERY).unref();
}

const app = createApp({
  play,
  webhookFetcher,
  vapid,
  prepareImage,
  prepareVideo: ffmpeg ? ffmpegPreparer(ffmpeg) : null,
  renderCard,
  faces,
  photoKeys: config.photos,
  renderIcon: sharpIconRenderer,
  cutPhoto: sharpPhotoCutter,
  db,
  auth,
  baseUrl: config.baseUrl,
  mode: config.mode,
  ...(config.trustProxy ? {} : { clientIp: (c) => getConnInfo(c).remote.address }),
  assets,
  store,
  secret,
  oldSecrets,
  secretBox: box,
  mailer,
  providers: config.providers,
  contactEmail: config.contactEmail,
  appLinks: config.appLinks,
  updateStatus: updateChecker({ current: config.release }),
  backups: nodeBackups,
  ...(adminIndex ? { adminIndex } : {}),
  staticFiles: serveStatic({
    root: publicDir,
    onFound: (path, c) => {
      // Hashed scripts and the management app's Vite assets never change; fonts rarely do.
      const immutable =
        /-[A-Z0-9]{8}\.js$/.test(path) || /\/app\/assets\//.test(path) || path.endsWith('.woff2');
      c.header(
        'Cache-Control',
        immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
      );
    },
  }),
});

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`Daymark is listening on ${info.address}:${info.port} for ${config.baseUrl.origin}`);
});

// Object storage may still be starting (as in Compose): keep trying for a while in the
// background, so the server listens and stops on a signal meanwhile.
void (async () => {
  for (let attempt = 1; ; attempt++) {
    try {
      await store.prepare();
      return;
    } catch (error) {
      if (error instanceof StorageRefused || attempt === 15) {
        console.error(
          `Image storage: ${error instanceof Error ? error.message : 'error'}. Uploads may fail; check its settings.`,
        );
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
})();

const stopBackups = backup
  ? scheduleBackups(async () => {
      const done = await nodeBackups.run();
      if (!done.ok || !written) throw new Error(done.error ?? 'nothing written');
      return written;
    }, backup.hour)
  : () => undefined;
if (backup) {
  console.log(
    `Backups: every night at ${String(backup.hour).padStart(2, '0')}:00 UTC to ${backup.bucket}/${backup.prefix}, keeping ${String(backup.keep)}.`,
  );
}

// Webhooks (M29), reminders (M24) and report summaries (M38): every half minute, send what fell
// due since the last look.
let sending = false;
const webhookTimer = setInterval(() => {
  if (sending) return;
  sending = true;
  const t = Date.now();
  sendDueWebhooks({ db, baseUrl: config.baseUrl, now: t, fetcher: webhookFetcher, box })
    .catch((error: unknown) => logError('Webhooks', error))
    .then(() =>
      sendDueReminders({
        db,
        baseUrl: config.baseUrl,
        now: t,
        // Push services are on the internet; never a local address.
        fetcher: webhookFetcher,
        mailer,
        vapid,
        secret,
        box,
        subject: config.pushSubject,
      }),
    )
    .catch((error: unknown) => logError('Reminders', error))
    // The admins' daily summary of new reports (M38), when mail is configured.
    .then(() => sendReportSummaries({ db, mailer, baseUrl: config.baseUrl, now: t }))
    .catch((error: unknown) => logError('Report summaries', error))
    .finally(() => (sending = false));
}, 30_000);

// Uploads nothing shows any more go once a day, an hour after start (M46).
const sweep = () => {
  // So do sign-ups nobody confirmed for a week (M35).
  try {
    sweepUnconfirmed(db, Date.now());
  } catch (error) {
    logError('Sign-up sweep', error);
  }
  void sweepUploads(db, store, Date.now()).catch((error: unknown) =>
    logError('Upload sweep', error),
  );
};
const firstSweep = setTimeout(sweep, 3600_000);
const sweepTimer = setInterval(sweep, 24 * 3600_000);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    stopBackups();
    clearInterval(webhookTimer);
    clearTimeout(firstSweep);
    clearInterval(sweepTimer);
    server.close(() => {
      close();
      process.exit(0);
    });
    // Browsers open connections ahead of use, and `close` waits for those too. What still runs after
    // five seconds is cut, before Docker kills the container at ten.
    setTimeout(() => {
      if ('closeAllConnections' in server) server.closeAllConnections();
    }, 5_000).unref();
  });
}

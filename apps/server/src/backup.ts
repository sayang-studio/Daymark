// Nightly backups (M22) to an S3-compatible bucket. The routine runs anywhere: the caller hands
// it a snapshot of the database, which only the Node server can make (better-sqlite3's
// serialize), so on Cloudflare there are no backups here (see docs/self-hosting.md).
import type { ObjectStore } from '@daymark/storage';

/** The folders of stored files a backup copies: owners' uploads and the image library. */
const MEDIA_FOLDERS = ['uploads', 'library'] as const;
const MANIFEST = 'manifest.json';
/** A backup folder's name, as `backupStamp` makes it; prune touches nothing else. */
const STAMP = /^\d{8}T\d{6}Z$/;

export type BackupOptions = {
  /** A consistent copy of the whole database file. */
  snapshot: () => Uint8Array | Promise<Uint8Array>;
  /** Where images live, or `null` when there are none to copy. */
  media: ObjectStore | null;
  /** The backup bucket. */
  target: ObjectStore;
  prefix: string;
  keep: number;
  now: number;
  release?: string | undefined;
};

export type BackupResult = { folder: string; files: number; removed: string[] };

/** `20270105T030000Z`: sorts by time and is a valid storage key. */
export function backupStamp(now: number): string {
  return new Date(now)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
}

async function gzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Writes one backup into its own folder, `<prefix>/<stamp>/`: `daymark.db.gz`, every stored
 * image under `media/`, and last `manifest.json`, which marks the backup complete. Then deletes
 * all but the newest `keep` complete backups, and any left unfinished.
 */
export async function runBackup(options: BackupOptions): Promise<BackupResult> {
  const { target, prefix, keep, now, media } = options;
  const folder = `${prefix}/${backupStamp(now)}`;
  const database = await gzip(await options.snapshot());
  await target.put(`${folder}/daymark.db.gz`, database, 'application/gzip');
  let files = 0;
  if (media) {
    for (const top of MEDIA_FOLDERS) {
      for (const key of await media.list(top)) {
        const object = await media.get(key);
        // Deleted since it was listed: the database snapshot no longer needs it either.
        if (!object) continue;
        await target.put(`${folder}/media/${key}`, object.body, object.contentType);
        files++;
      }
    }
  }
  const manifest = {
    format: 1,
    createdAt: new Date(now).toISOString(),
    release: options.release ?? null,
    database: 'daymark.db.gz',
    media: files,
  };
  await target.put(
    `${folder}/${MANIFEST}`,
    new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
    'application/json',
  );
  return { folder, files, removed: await prune(target, prefix, keep, folder) };
}

/** Deletes every backup folder but the newest `keep` complete ones; returns the folders removed. */
async function prune(
  target: ObjectStore,
  prefix: string,
  keep: number,
  current: string,
): Promise<string[]> {
  const byFolder = new Map<string, string[]>();
  for (const key of await target.list(prefix)) {
    const stamp = key.slice(prefix.length + 1).split('/')[0];
    // Only folders Daymark named, so other files under the prefix are never deleted.
    if (!stamp || !STAMP.test(stamp)) continue;
    const folder = `${prefix}/${stamp}`;
    byFolder.set(folder, [...(byFolder.get(folder) ?? []), key]);
  }
  const complete = [...byFolder]
    .filter(([, keys]) => keys.some((k) => k.endsWith(`/${MANIFEST}`)))
    .map(([folder]) => folder)
    .sort()
    .reverse();
  const kept = new Set([current, ...complete.slice(0, keep)]);
  const removed: string[] = [];
  for (const [folder, keys] of byFolder) {
    if (kept.has(folder)) continue;
    // The manifest first, so a folder half deleted no longer counts as a backup.
    await target.delete(keys.filter((k) => k.endsWith(`/${MANIFEST}`)));
    await target.delete(keys.filter((k) => !k.endsWith(`/${MANIFEST}`)));
    removed.push(folder);
  }
  return removed.sort();
}

/** Milliseconds from `now` to the next time the UTC clock shows `hour`:00. */
export function untilHour(now: number, hour: number): number {
  const d = new Date(now);
  let next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour);
  if (next <= now) next += 86_400_000;
  return next - now;
}

/**
 * Runs `backup` every day at `hour` UTC until the returned function is called. A failed backup is
 * logged and tried again the next night.
 */
export function scheduleBackups(
  backup: () => Promise<BackupResult>,
  hour: number,
  log: Pick<Console, 'log' | 'error'> = console,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = 0;
  const plan = () => {
    const now = Date.now();
    // A timer may fire a few milliseconds early; counting on from the hour it was set for keeps
    // that from looking like an hour still to come, which made two backups a night.
    const from = Math.max(now, due);
    due = from + untilHour(from, hour);
    timer = setTimeout(() => {
      void backup()
        .then(
          (r) =>
            log.log(
              `Backup written to ${r.folder} (${String(r.files)} images)` +
                (r.removed.length ? `; removed ${r.removed.join(', ')}` : ''),
            ),
          (error: unknown) => log.error(`Backup failed: ${String(error)}`),
        )
        .finally(plan);
    }, due - now);
    // Never keeps the process alive on its own.
    if (typeof timer === 'object' && 'unref' in timer) timer.unref();
  };
  plan();
  return () => clearTimeout(timer);
}

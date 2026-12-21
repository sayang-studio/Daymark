// Backups on Cloudflare (M54): a nightly dump of the Durable Object's database and a copy of
// every photograph in a second R2 bucket, kept for 30 days. Runs on any ObjectStore, so tests
// use a folder; the Worker hands it the two buckets and the object's own SQL.
import type { ObjectStore } from '@daymark/storage';

import { backupStamp } from './backup';

/** One SQL statement's result: column names and rows of plain values. */
export type SqlRun = (query: string) => { columns: string[]; rows: unknown[][] };

/** How long dumps and the photographs of deleted moments are kept: Cloudflare's own window. */
export const KEEP_DAYS = 30;
const DAY = 86_400_000;
const MEDIA_FOLDERS = ['uploads', 'library'] as const;
/** Keys that disappeared from the media bucket, with when they were first seen missing. */
const GONE = 'state/gone.json';
const DUMP = /^db\/(\d{8}T\d{6}Z)\.sql\.gz$/;

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

function literal(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return `'${value.replaceAll("'", "''")}'`;
  const bytes =
    value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : ArrayBuffer.isView(value)
        ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        : null;
  if (!bytes) return `'${String(value).replaceAll("'", "''")}'`;
  return `X'${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}'`;
}

/**
 * The whole database as SQL text, as `sqlite3 .dump` writes it: tables with their rows, then
 * indexes, triggers and views. Cloudflare's own tables (`_cf_…`) are left out. `sqlite3 x.db <
 * dump.sql` makes a database file of it that the Node server opens.
 */
export function dumpDatabase(run: SqlRun): string {
  const out = ['PRAGMA foreign_keys=OFF;', 'BEGIN TRANSACTION;'];
  const schema = run(
    "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name",
  ).rows as [string, string, string][];
  for (const [type, name, sql] of schema) {
    out.push(`${sql};`);
    if (type !== 'table') continue;
    for (const row of run(`SELECT * FROM ${quote(name)}`).rows) {
      out.push(`INSERT INTO ${quote(name)} VALUES(${row.map(literal).join(',')});`);
    }
  }
  out.push('COMMIT;', '');
  return out.join('\n');
}

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export type CloudBackupResult = {
  /** When it ran, in milliseconds. */
  at: number;
  /** The dump's key in the backup bucket and its size in bytes. */
  database: { key: string; bytes: number };
  /** Photographs copied this time, and how many the backup holds. */
  copied: number;
  photographs: number;
  /** Photographs the database shows but the media bucket lost, copied back from the backup. */
  restored: number;
  /** Dumps and photographs older than the keep window, deleted. */
  removed: number;
};

export type CloudBackupOptions = {
  run: SqlRun;
  /** The media bucket. */
  media: ObjectStore;
  /** The backup bucket: `db/` holds the dumps, `media/` the photographs, `state/` its notes. */
  target: ObjectStore;
  now: number;
  /** Of these storage folders (`uploads/<owner>/<id>`, a library key), those still shown. */
  inUse: (folders: string[]) => Set<string>;
  keepDays?: number;
};

const folderOf = (key: string) => key.slice(0, key.lastIndexOf('/'));

/**
 * Writes tonight's dump, copies every photograph the backup lacks, puts back photographs the
 * database still shows but the media bucket lost (after a restore to an earlier time), and
 * deletes what is older than `keepDays`: dumps by their time, photographs by when they left the
 * media bucket.
 */
export async function runCloudBackup(options: CloudBackupOptions): Promise<CloudBackupResult> {
  const { run, media, target, now, inUse } = options;
  const keep = (options.keepDays ?? KEEP_DAYS) * DAY;
  const key = `db/${backupStamp(now)}.sql.gz`;
  const dump = await gzip(dumpDatabase(run));
  await target.put(key, dump, 'application/gzip');

  const source = new Set<string>();
  const copy = new Set<string>();
  for (const top of MEDIA_FOLDERS) {
    for (const k of await media.list(top)) source.add(k);
    for (const k of await target.list(`media/${top}`)) copy.add(k.slice('media/'.length));
  }

  let copied = 0;
  for (const k of source) {
    if (copy.has(k)) continue;
    const object = await media.get(k);
    // Deleted since it was listed.
    if (!object) continue;
    await target.put(`media/${k}`, object.body, object.contentType);
    copy.add(k);
    copied++;
  }

  const missing = [...copy].filter((k) => !source.has(k));
  const shown = inUse([...new Set(missing.map(folderOf))]);
  let restored = 0;
  for (const k of missing) {
    if (!shown.has(folderOf(k))) continue;
    const object = await target.get(`media/${k}`);
    if (!object) continue;
    await media.put(k, object.body, object.contentType);
    source.add(k);
    restored++;
  }

  const saved = await target.get(GONE);
  const before = saved
    ? (JSON.parse(new TextDecoder().decode(saved.body)) as Record<string, number>)
    : {};
  const gone: Record<string, number> = {};
  const expired: string[] = [];
  for (const k of copy) {
    if (source.has(k)) continue;
    const since = before[k] ?? now;
    if (now - since >= keep) expired.push(`media/${k}`);
    else gone[k] = since;
  }
  await target.delete(expired);
  await target.put(GONE, new TextEncoder().encode(JSON.stringify(gone)), 'application/json');

  const old = (await target.list('db')).filter((k) => {
    const stamp = DUMP.exec(k)?.[1];
    return stamp !== undefined && k !== key && now - stampTime(stamp) >= keep;
  });
  await target.delete(old);

  return {
    at: now,
    database: { key, bytes: dump.byteLength },
    copied,
    photographs: copy.size - expired.length,
    restored,
    removed: expired.length + old.length,
  };
}

/** `20270105T030000Z` back to milliseconds. */
function stampTime(stamp: string): number {
  const [, y, mo, d, h, mi, s] = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(stamp) ?? [];
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
}

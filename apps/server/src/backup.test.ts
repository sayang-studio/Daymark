// Tests for backups and their schedule.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { createDeck, createUser, getDeck } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { folderStore, type ObjectStore } from '@daymark/storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { backupStamp, runBackup, scheduleBackups, untilHour } from './backup';

let dir: string;
let media: ObjectStore;
let target: ObjectStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'daymark-backup-'));
  media = folderStore(join(dir, 'media'));
  target = folderStore(join(dir, 'bucket'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const DAY = 86_400_000;
const T0 = Date.parse('2027-01-05T03:00:00Z');
const png = new Uint8Array([137, 80, 78, 71]);

describe('backups', () => {
  it('writes the database and every stored image, and the copy opens with its decks', async () => {
    const source = openDatabase({ path: ':memory:' });
    const ana = createUser(source.db, { email: 'ana@example.com', name: 'Ana', role: 'admin' });
    const deck = createDeck(source.db, ana.id, { name: 'Winter' });
    await media.put(`uploads/${ana.id}/img1/640.webp`, png, 'image/webp');
    await media.put('library/dusk.jpg', png, 'image/jpeg');

    const result = await runBackup({
      snapshot: source.serialize,
      media,
      target,
      prefix: 'daymark-backups',
      keep: 7,
      now: T0,
      release: 'v1.2.0',
    });
    source.close();
    expect(result).toEqual({ folder: 'daymark-backups/20270105T030000Z', files: 2, removed: [] });

    const keys = (await target.list('daymark-backups')).sort();
    expect(keys).toEqual([
      'daymark-backups/20270105T030000Z/daymark.db.gz',
      'daymark-backups/20270105T030000Z/manifest.json',
      'daymark-backups/20270105T030000Z/media/library/dusk.jpg',
      `daymark-backups/20270105T030000Z/media/uploads/${ana.id}/img1/640.webp`,
    ]);
    const manifest = await target.get('daymark-backups/20270105T030000Z/manifest.json');
    expect(JSON.parse(new TextDecoder().decode(manifest?.body))).toMatchObject({
      format: 1,
      release: 'v1.2.0',
      media: 2,
    });

    // Restoring is putting the unzipped file in place of daymark.db.
    const gz = await target.get('daymark-backups/20270105T030000Z/daymark.db.gz');
    const file = join(dir, 'restored.db');
    writeFileSync(file, gunzipSync(gz?.body ?? new Uint8Array()));
    const restored = openDatabase({ path: file });
    expect(getDeck(restored.db, ana.id, deck.id)?.name).toBe('Winter');
    restored.close();
  });

  it('keeps the newest complete backups and clears away unfinished ones', async () => {
    const snapshot = () => new Uint8Array([1, 2, 3]);
    // Something else under the prefix, which isn't Daymark's to delete.
    await target.put('b/notes/readme.txt', png, 'text/plain');
    // An unfinished backup from a night the server stopped halfway.
    await target.put(`b/${backupStamp(T0 - DAY / 2)}/daymark.db.gz`, png, 'application/gzip');
    const removed: string[][] = [];
    for (let night = 0; night < 4; night++) {
      const r = await runBackup({
        snapshot,
        media: null,
        target,
        prefix: 'b',
        keep: 2,
        now: T0 + night * DAY,
      });
      removed.push(r.removed);
    }
    const folders = [...new Set((await target.list('b')).map((k) => k.split('/')[1]))].sort();
    expect(folders).toEqual(['20270107T030000Z', '20270108T030000Z', 'notes']);
    expect(removed[0]).toEqual(['b/20270104T150000Z']);
    expect(removed[3]).toEqual(['b/20270106T030000Z']);
  });
});

describe('untilHour', () => {
  it('waits for the next time the UTC clock shows the hour', () => {
    expect(untilHour(Date.parse('2027-01-05T01:30:00Z'), 3)).toBe(90 * 60_000);
    expect(untilHour(Date.parse('2027-01-05T03:00:00Z'), 3)).toBe(DAY);
    expect(untilHour(Date.parse('2027-01-05T23:00:00Z'), 3)).toBe(4 * 3_600_000);
  });
});

describe('scheduleBackups', () => {
  afterEach(() => vi.useRealTimers());

  it('makes one backup a night when its timer fires a little early', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2027-01-05T02:59:59.990Z'));
    const quiet = { log: () => undefined, error: () => undefined };
    // The clock reads just before 03:00 when the backup runs, as a timer that fired early sees it.
    const backup = vi.fn(() => {
      vi.setSystemTime(Date.parse('2027-01-05T02:59:59.995Z'));
      return Promise.resolve({ folder: 'f', files: 0, removed: [] });
    });
    const stop = scheduleBackups(backup, 3, quiet);
    await vi.advanceTimersByTimeAsync(10);
    expect(backup).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(backup).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(DAY);
    expect(backup).toHaveBeenCalledTimes(2);
    stop();
  });
});

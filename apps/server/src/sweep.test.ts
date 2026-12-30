// M46: uploads no moment, deck or guest's photo shows any more leave storage after a week.
import { mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DEFAULT_SETTINGS } from '@daymark/core';
import { KEYS_PER_QUERY, createDeck, createUser, getSettings, type Db } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { folderStore, type ObjectStore } from '@daymark/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SWEEP_EVERY, UPLOAD_GRACE_MS, sweepUploads, sweepWhenDue } from './media';

const NOW = Date.parse('2027-01-10T12:00:00Z');
const DAY = 24 * 3600_000;

let db: Db;
let close: () => void;
let dir: string;
let store: ObjectStore;
let owner: string;

/** Stores an upload's two sizes as written `daysAgo` days before NOW. */
async function upload(id: string, daysAgo: number) {
  for (const size of ['640', '1280']) {
    const key = `uploads/${owner}/${id}/${size}.webp`;
    await store.put(key, new Uint8Array([1]), 'image/webp');
    const at = (NOW - daysAgo * DAY) / 1000;
    utimesSync(join(dir, key), at, at);
  }
  return `uploads/${owner}/${id}`;
}

beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  dir = mkdtempSync(join(tmpdir(), 'daymark-sweep-'));
  store = folderStore(dir);
  owner = createUser(db, { email: 'ana@example.com', name: 'Ana', role: 'admin' }).id;
});
afterEach(() => {
  close();
  rmSync(dir, { recursive: true, force: true });
});

describe('the upload sweep', () => {
  it('deletes only uploads nothing shows, once they are a week old', async () => {
    const shown = await upload('shown', 30);
    const dropped = await upload('dropped', 30);
    const fresh = await upload('fresh', 2);
    createDeck(db, owner, {
      name: 'Winter',
      events: [
        {
          headline: 'Snow',
          localDateTime: '2027-02-01T09:00',
          timeZone: 'Europe/Copenhagen',
          images: [{ source: { kind: 'upload', key: shown } }],
        },
      ],
    });

    expect(await sweepUploads(db, store, NOW)).toBe(1);
    const left = (await store.list('uploads')).sort();
    expect(left.some((k) => k.startsWith(`${dropped}/`))).toBe(false);
    expect(left.filter((k) => k.startsWith(`${shown}/`))).toHaveLength(2);
    expect(left.filter((k) => k.startsWith(`${fresh}/`))).toHaveLength(2);
    // Nothing more to do on the next pass.
    expect(await sweepUploads(db, store, NOW)).toBe(0);
    // The fresh one goes once its week is up.
    expect(await sweepUploads(db, store, NOW + UPLOAD_GRACE_MS)).toBe(1);
  });

  it('looks uploads up in batches a Durable Object can bind', async () => {
    const count = KEYS_PER_QUERY * 2 + 5;
    for (let i = 0; i < count; i++) await upload(`old-${String(i)}`, 30);
    const kept = await upload('kept', 30);
    createDeck(db, owner, {
      name: 'Spring',
      events: [
        {
          headline: 'Blossom',
          localDateTime: '2027-04-01T09:00',
          timeZone: 'Europe/Copenhagen',
          images: [{ source: { kind: 'upload', key: kept } }],
        },
      ],
    });
    expect(await sweepUploads(db, store, NOW)).toBe(count);
    expect(await store.list('uploads')).toHaveLength(2);
  });

  it('runs once a day however often a server restarts, and again after one that failed', async () => {
    const broken: ObjectStore = { ...store, sizes: () => Promise.reject(new Error('no storage')) };
    await expect(sweepWhenDue(db, broken, NOW)).rejects.toThrow('no storage');
    await upload('dropped', 30);
    expect(await sweepWhenDue(db, store, NOW)).toBe(true);
    expect(await store.list('uploads')).toHaveLength(0);
    // Each start asks again; the database knows it ran.
    expect(await sweepWhenDue(db, store, NOW + 3600_000)).toBe(false);
    expect(await sweepWhenDue(db, store, NOW + SWEEP_EVERY)).toBe(true);
    // A clock set back again doesn't hold it off until that later time.
    expect(await sweepWhenDue(db, store, NOW)).toBe(true);
    // The instance's settings beside it are untouched.
    expect(getSettings(db)).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps an upload whose store gives no time', async () => {
    await upload('timeless', 30);
    const timeless: ObjectStore = {
      ...store,
      sizes: async (folder) => (await store.sizes(folder)).map((f) => ({ ...f, modified: 0 })),
    };
    expect(await sweepUploads(db, timeless, NOW)).toBe(0);
  });
});

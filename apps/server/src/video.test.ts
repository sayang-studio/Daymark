// M27: video backgrounds. Uploading a clip (or a Live Photo's clip and still), serving it in parts,
// showing it on the deck page and never on a covered moment, and carrying it through an export.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { unzip, type Deck, type UploadedImage } from '@daymark/core';
import { createEvents, updateSettings, type Db, type User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import {
  VideoError,
  folderStore,
  variantKey,
  videoKey,
  type ObjectStore,
  type VideoPreparer,
} from '@daymark/storage';
import { prepareImage } from '@daymark/storage/sharp';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import { joining } from './test-accounts';
import { byteRange } from './media';
import { importLimit } from './transfer';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
const NOW = Date.parse('2026-12-05T11:00:00Z');

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let dir: string;
let store: ObjectStore;
let ana: Who;
let prepared: { kind: string; bytes: number }[];

/** Bytes that start like an MP4, as the import checks; the rest is the size and format. */
const fakeClip = (label: string) =>
  new Uint8Array([0, 0, 0, 16, ...new TextEncoder().encode(`ftypisom${label}`)]);

const png = (r: number) =>
  sharp({ create: { width: 64, height: 36, channels: 3, background: { r, g: 80, b: 120 } } })
    .png()
    .toBuffer()
    .then((b) => new Uint8Array(b));

/** Stands in for ffmpeg: a too-long clip is refused, anything else gives two sizes in MP4. */
const prepareVideo: VideoPreparer = async (input, kind) => {
  prepared.push({ kind, bytes: input.byteLength });
  if (new TextDecoder().decode(input).includes('too long')) {
    throw new VideoError('The video is longer than 20 seconds');
  }
  return {
    width: 1920,
    height: 1080,
    seconds: 12.34,
    poster: await png(200),
    renditions: [
      { size: 960, format: 'mp4', body: fakeClip('960') },
      { size: 1920, format: 'mp4', body: fakeClip('1920') },
    ],
  };
};

function build(options: { video: boolean }) {
  app = createApp({
    db,
    auth,
    baseUrl: BASE,
    mode: 'multi-user',
    now: () => NOW,
    store,
    prepareImage,
    prepareVideo: options.video ? prepareVideo : null,
  });
}

async function request(
  path: string,
  init: { method?: string; json?: unknown; cookie?: string; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { origin: BASE.origin, ...init.headers };
  if (init.cookie) headers.cookie = init.cookie;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, {
    method: init.method ?? 'GET',
    headers,
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
  });
}
async function call(path: string, init: Parameters<typeof request>[1] = {}) {
  const res = await request(path, init);
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : null };
}

async function signUp(email: string, name: string): Promise<Who> {
  const via = await joining(auth, db, email, name, PASSWORD);
  const res = await request(via.path, {
    method: 'POST',
    json: via.json,
  });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .find((c) => c.startsWith('daymark.session_token='));
  if (!cookie) throw new Error(`Sign-up failed: ${String(res.status)}`);
  const me = (await (await request('/api/me', { cookie })).json()) as User;
  return { ...me, cookie };
}

async function uploadVideo(fields: { file: Uint8Array; still?: Uint8Array; kind?: string }) {
  const form = new FormData();
  form.set(
    'file',
    new File([fields.file as Uint8Array<ArrayBuffer>], 'clip.mov', { type: 'video/quicktime' }),
  );
  if (fields.still) {
    form.set(
      'still',
      new File([fields.still as Uint8Array<ArrayBuffer>], 'still.jpg', { type: 'image/jpeg' }),
    );
  }
  if (fields.kind) form.set('kind', fields.kind);
  const res = await app.request('/api/videos', {
    method: 'POST',
    headers: { origin: BASE.origin, cookie: ana.cookie },
    body: form,
  });
  return { status: res.status, body: (await res.json()) as UploadedImage & { error?: string } };
}

beforeEach(async () => {
  prepared = [];
  ({ db, close } = openDatabase({ path: ':memory:' }));
  dir = mkdtempSync(join(tmpdir(), 'daymark-video-'));
  store = folderStore(dir);
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user', rateLimit: false });
  build({ video: true });
  ana = await signUp('ana@example.com', 'Ana');
});
afterEach(() => {
  close();
  rmSync(dir, { recursive: true, force: true });
});

describe('uploading a video', () => {
  it('stores its sizes beside a poster and answers with the clip', async () => {
    const res = await uploadVideo({ file: fakeClip('a clip') });
    expect(res.status).toBe(201);
    expect(res.body.video).toEqual({
      kind: 'loop',
      seconds: 12.3,
      sizes: [960, 1920],
      formats: ['mp4'],
    });
    const { key } = res.body.source;
    expect(key).toMatch(new RegExp(`^uploads/${ana.id}/[0-9a-f-]{36}$`));
    expect(await store.get(videoKey(key, 960, 'mp4'))).not.toBeNull();
    // The poster is an image like any other, at the same key.
    const poster = await app.request(`/media/${key}?w=640`);
    expect(poster.headers.get('content-type')).toBe('image/webp');
    expect(res.body).toMatchObject({ width: 64, height: 36 });
  });

  it('makes a Live Photo of a clip with its still, which becomes the poster', async () => {
    const still = await png(10);
    const res = await uploadVideo({ file: fakeClip('live'), still });
    expect(res.status).toBe(201);
    expect(res.body.video?.kind).toBe('live');
    expect(prepared).toEqual([{ kind: 'live', bytes: fakeClip('live').byteLength }]);
    const poster = await app.request(`/media/${res.body.source.key}?w=640`);
    const { dominant } = await sharp(new Uint8Array(await poster.arrayBuffer())).stats();
    expect(dominant.r).toBeLessThan(60);
  });

  it('takes a frame of the clip when the still can’t be read', async () => {
    const res = await uploadVideo({
      file: fakeClip('live'),
      still: new TextEncoder().encode('HEIC?'),
    });
    expect(res.status).toBe(201);
    const poster = await app.request(`/media/${res.body.source.key}?w=640`);
    const { dominant } = await sharp(new Uint8Array(await poster.arrayBuffer())).stats();
    expect(dominant.r).toBeGreaterThan(150);
  });

  it('says why a clip is refused', async () => {
    const res = await uploadVideo({ file: fakeClip('too long') });
    expect(res.status).toBe(415);
    expect(JSON.stringify(res.body)).toContain('longer than 20 seconds');
  });

  it('is off without a way to prepare videos, and when uploads are off', async () => {
    let instance = (await call('/api/instance')).body as { video: boolean };
    expect(instance.video).toBe(true);
    build({ video: false });
    instance = (await call('/api/instance')).body as { video: boolean };
    expect(instance.video).toBe(false);
    expect((await uploadVideo({ file: fakeClip('x') })).status).toBe(503);
    build({ video: true });
    await call('/api/settings', {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { imageSources: { uploads: false, library: true, urls: true } },
    });
    expect((await uploadVideo({ file: fakeClip('x') })).status).toBe(403);
  });

  it('refuses a video on an image that isn’t an upload', async () => {
    const made = await call('/api/decks', {
      method: 'POST',
      cookie: ana.cookie,
      json: {
        name: 'Summer',
        events: [
          {
            localDateTime: '2027-07-01T09:00',
            timeZone: 'Europe/Copenhagen',
            headline: 'Ferry',
            images: [
              {
                source: { kind: 'url', url: 'https://images.example.com/a.jpg' },
                video: { kind: 'loop', seconds: 4, sizes: [960], formats: ['mp4'] },
              },
            ],
          },
        ],
      },
    });
    expect(made.status).toBe(400);
  });
});

describe('serving a video', () => {
  let key: string;
  beforeEach(async () => {
    key = (await uploadVideo({ file: fakeClip('a clip') })).body.source.key;
  });

  it('answers with the size asked for, whole or in parts', async () => {
    const whole = await app.request(`/media/${key}?f=mp4&w=1920`);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('video/mp4');
    expect(whole.headers.get('accept-ranges')).toBe('bytes');
    expect(new TextDecoder().decode(await whole.arrayBuffer())).toContain('1920');

    const part = await app.request(`/media/${key}?f=mp4&w=960`, {
      headers: { range: 'bytes=4-11' },
    });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 4-11/${String(fakeClip('960').length)}`);
    expect(new TextDecoder().decode(await part.arrayBuffer())).toBe('ftypisom');

    const beyond = await app.request(`/media/${key}?f=mp4`, { headers: { range: 'bytes=999-' } });
    expect(beyond.status).toBe(416);
  });

  it('falls back to the size there is, and has no WebM it didn’t make', async () => {
    await store.delete([videoKey(key, 1920, 'mp4')]);
    const res = await app.request(`/media/${key}?f=mp4&w=1920`);
    expect(new TextDecoder().decode(await res.arrayBuffer())).toContain('960');
    expect((await app.request(`/media/${key}?f=webm`)).status).toBe(404);
    expect((await app.request(`/media/${key}?f=avi`)).status).toBe(404);
  });

  it('reads only the part asked for from storage', async () => {
    const whole = vi.spyOn(store, 'get');
    const part = vi.spyOn(store, 'getPart');
    const tail = await app.request(`/media/${key}?f=mp4&w=960`, { headers: { range: 'bytes=-4' } });
    expect(tail.status).toBe(206);
    expect((await tail.arrayBuffer()).byteLength).toBe(4);
    expect(part).toHaveBeenCalledTimes(1);
    expect(whole).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('answers for parts of the size there is', async () => {
    await store.delete([videoKey(key, 1920, 'mp4')]);
    const res = await app.request(`/media/${key}?f=mp4&w=1920`, { headers: { range: 'bytes=4-' } });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toMatch(/^bytes 4-/);
    const none = await app.request(`/media/${key}?f=webm`, { headers: { range: 'bytes=0-1' } });
    expect(none.status).toBe(404);
  });

  it('reads byte ranges as browsers send them', () => {
    expect(byteRange(undefined)).toBeNull();
    expect(byteRange('bytes=0-')).toEqual({ start: 0 });
    expect(byteRange('bytes=0-1')).toEqual({ start: 0, end: 1 });
    expect(byteRange('bytes=-10')).toEqual({ suffix: 10 });
    expect(byteRange('bytes=-')).toBeNull();
    expect(byteRange('bytes=0-1,5-6')).toBeNull();
    expect(byteRange(`bytes=${'9'.repeat(400)}-`)).toEqual({ start: Number.MAX_SAFE_INTEGER });
  });
});

describe('on the deck page', () => {
  async function deckWith(extra: Record<string, unknown>) {
    const res = await uploadVideo({ file: fakeClip('a clip') });
    const made = await call('/api/decks', {
      method: 'POST',
      cookie: ana.cookie,
      json: {
        name: 'Summer',
        events: [
          {
            localDateTime: '2027-07-01T09:00',
            timeZone: 'Europe/Copenhagen',
            headline: 'Ferry to the islands',
            images: [{ source: res.body.source, video: res.body.video }],
            ...extra,
          },
        ],
      },
    });
    expect(made.status).toBe(201);
    const deck = made.body as Deck;
    await call(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      cookie: ana.cookie,
      json: { access: 'link', slug: 'summer' },
    });
    return { deck, key: res.body.source.key };
  }

  it('plays it over its poster, loading nothing before the script decides', async () => {
    const { key } = await deckWith({});
    const page = await (await request('/d/summer')).text();
    expect(page).toContain(`data-src="/media/${key}?f=mp4&amp;w=960"`);
    expect(page).toContain(`data-src-large="/media/${key}?f=mp4&amp;w=1920"`);
    expect(page).toContain('preload="none"');
    expect(page).toContain('data-pause-video');
  });

  it('keeps a covered moment’s video and poster from visitors (M25)', async () => {
    const { key } = await deckWith({
      reveal: { localDateTime: '2027-06-01T07:00', timeZone: 'Europe/Copenhagen' },
    });
    const page = await (await request('/d/summer')).text();
    expect(page).toContain('data-covered');
    expect(page).not.toContain(key);
    expect(page).not.toContain('<video');
  });

  it('carries the clip through an export and back in, without preparing it again', async () => {
    const { deck, key } = await deckWith({});
    const res = await request(`/api/decks/${deck.id}/export`, { cookie: ana.cookie });
    const archive = new Uint8Array(await res.arrayBuffer());
    const files = await unzip(archive, { maxEntries: 50, maxBytes: 10_000_000 });
    const doc = JSON.parse(new TextDecoder().decode(files.get('deck.json'))) as {
      version: number;
      deck: { events: { images: { video?: { files: { file: string }[] } }[] }[] };
    };
    expect(doc.version).toBeGreaterThanOrEqual(6);
    const clips = doc.deck.events[0]?.images[0]?.video?.files ?? [];
    expect(clips).toHaveLength(2);
    expect(new TextDecoder().decode(files.get(clips[1]?.file ?? ''))).toContain('1920');

    prepared = [];
    const imported = await app.request('/api/decks/import', {
      method: 'POST',
      headers: { origin: BASE.origin, cookie: ana.cookie, 'content-type': 'application/zip' },
      body: archive,
    });
    expect(imported.status).toBe(201);
    const copy = (await imported.json()) as Deck;
    const image = copy.events[0]?.images[0];
    expect(image?.video).toEqual({
      kind: 'loop',
      seconds: 12.3,
      sizes: [960, 1920],
      formats: ['mp4'],
    });
    const newKey = image?.source.kind === 'upload' ? image.source.key : '';
    expect(newKey).not.toBe(key);
    expect(prepared).toEqual([]);
    const served = await app.request(`/media/${newKey}?f=mp4&w=1920`);
    expect(new TextDecoder().decode(await served.arrayBuffer())).toContain('1920');
  });

  it('counts an imported clip and its poster as one video, never as a photograph', async () => {
    const { deck } = await deckWith({});
    const res = await request(`/api/decks/${deck.id}/export`, { cookie: ana.cookie });
    const archive = new Uint8Array(await res.arrayBuffer());
    const cy = await signUp('cy@example.com', 'Cy');
    const bring = async (quotas: { photos: number | null; videos: number | null }) => {
      updateSettings(db, { quotas: { storageMb: null, decks: null, ...quotas } });
      const imported = await app.request('/api/decks/import', {
        method: 'POST',
        headers: { origin: BASE.origin, cookie: cy.cookie, 'content-type': 'application/zip' },
        body: archive,
      });
      return {
        status: imported.status,
        body: (await imported.json()) as Deck & { error?: string },
      };
    };
    // Cy keeps one photograph, the most allowed, and no video yet: the video comes in, but once.
    await store.put(variantKey(`uploads/${cy.id}/own`, 640), new Uint8Array(1), 'image/webp');
    const first = await bring({ photos: 1, videos: 1 });
    expect(first.status).toBe(201);
    expect(first.body.events[0]?.images[0]?.video?.sizes).toEqual([960, 1920]);
    const stored = await store.list(`uploads/${cy.id}`);
    const second = await bring({ photos: 1, videos: 1 });
    expect(second.status).toBe(403);
    expect(second.body.error).toMatch(/1 of 1 videos/);
    expect(await store.list(`uploads/${cy.id}`)).toEqual(stored);
  });

  it('says when an export is more than an import takes', async () => {
    const { deck } = await deckWith({});
    const over = async () => {
      const res = await request(`/api/decks/${deck.id}/export`, { cookie: ana.cookie });
      expect(res.status).toBe(200);
      return res.headers.get('x-daymark-too-large');
    };
    expect(await over()).toBeNull();
    // The clip's poster and twenty moments with twenty photographs each: 401.
    const keys = Array.from({ length: 400 }, (_, n) => `uploads/${ana.id}/p${String(n)}`);
    await Promise.all(
      keys.map((key) => store.put(variantKey(key, 640), new Uint8Array(1), 'image/webp')),
    );
    createEvents(
      db,
      ana.id,
      deck.id,
      Array.from({ length: 20 }, (_, n) => ({
        localDateTime: '2027-07-02T09:00',
        timeZone: 'Europe/Copenhagen',
        headline: `Day ${String(n)}`,
        images: keys
          .slice(n * 20, n * 20 + 20)
          .map((key) => ({ source: { kind: 'upload' as const, key } })),
      })),
    );
    expect(await over()).toBe('photos');
    expect(importLimit(100 * 1024 * 1024, 400)).toBeNull();
    expect(importLimit(100 * 1024 * 1024 + 1, 400)).toBe('size');
  });
});

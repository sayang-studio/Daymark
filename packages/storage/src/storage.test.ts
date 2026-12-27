// Tests for the folder and S3 stores and preparing images.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { ImageError, looksLikeHeic, pickWidth, variantKey } from './images';
import { r2Store, type R2BucketLike } from './r2';
import type { ByteRange, StoredPart } from './range';
import { prepareImage } from './sharp';
import { StorageRefused, folderStore, s3Store } from './store';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('folderStore', () => {
  it('keeps, returns and deletes objects', async () => {
    const store = folderStore(mkdtempSync(join(tmpdir(), 'daymark-store-')));
    await store.put('uploads/u1/a/640.webp', bytes('hi'), 'image/webp');
    const got = await store.get('uploads/u1/a/640.webp');
    expect(got?.contentType).toBe('image/webp');
    expect(new TextDecoder().decode(got?.body)).toBe('hi');
    await store.delete(['uploads/u1/a/640.webp']);
    expect(await store.get('uploads/u1/a/640.webp')).toBeNull();
  });

  it('finds nothing at a key that runs on past a stored file', async () => {
    const store = folderStore(mkdtempSync(join(tmpdir(), 'daymark-store-')));
    await store.put('uploads/u1/a/640.webp', bytes('hi'), 'image/webp');
    expect(await store.get('uploads/u1/a/640.webp/1280.webp')).toBeNull();
  });

  it('lists the keys under a folder, and none for a folder that isn’t there', async () => {
    const store = folderStore(mkdtempSync(join(tmpdir(), 'daymark-store-')));
    await store.put('uploads/u1/a/640.webp', bytes('a'), 'image/webp');
    await store.put('uploads/u1/a/1280.webp', bytes('a'), 'image/webp');
    await store.put('uploads/u1/b/640.webp', bytes('b'), 'image/webp');
    await store.put('uploads/u10/c/640.webp', bytes('c'), 'image/webp');
    expect((await store.list('uploads/u1')).sort()).toEqual([
      'uploads/u1/a/1280.webp',
      'uploads/u1/a/640.webp',
      'uploads/u1/b/640.webp',
    ]);
    expect(await store.list('uploads/nobody')).toEqual([]);
    const sizes = (await store.sizes('uploads/u1')).sort((a, b) => a.key.localeCompare(b.key));
    expect(sizes.map(({ key, size }) => ({ key, size }))).toEqual([
      { key: 'uploads/u1/a/1280.webp', size: 1 },
      { key: 'uploads/u1/a/640.webp', size: 1 },
      { key: 'uploads/u1/b/640.webp', size: 1 },
    ]);
    // When each was written, for the sweep of uploads nothing shows (M46).
    for (const { modified } of sizes) expect(Math.abs(modified - Date.now())).toBeLessThan(60_000);
  });

  it('refuses keys that would leave its folder', async () => {
    const store = folderStore(mkdtempSync(join(tmpdir(), 'daymark-store-')));
    for (const key of ['../x', '/etc/passwd', 'a/../../x']) {
      await expect(store.get(key)).rejects.toThrow();
    }
  });
});

describe('getPart', () => {
  // The same answers from every store, for a file of ten bytes.
  const file = '0123456789';
  const key = 'uploads/u1/clip/960.mp4';
  const text = (part: StoredPart | null) =>
    part && { ...part, body: part.body && new TextDecoder().decode(part.body) };

  /** A bucket's HTTP answers for the one file, `Range` included; `ignore` sends all of it. */
  const s3 = (seen: Request[] = [], ignore = false) =>
    s3Store(
      {
        endpoint: 'http://storage:9000',
        bucket: 'daymark',
        region: 'us-east-1',
        accessKeyId: 'k',
        secretAccessKey: 's',
      },
      (input) => {
        const req = input as Request;
        seen.push(req);
        if (!req.url.endsWith(key)) return Promise.resolve(new Response(null, { status: 404 }));
        if (req.method === 'HEAD') {
          return Promise.resolve(new Response(null, { headers: { 'content-length': '10' } }));
        }
        const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '');
        if (!m || ignore || (m[1] && m[2] && Number(m[2]) < Number(m[1]))) {
          return Promise.resolve(new Response(file));
        }
        const start = m[1] ? Number(m[1]) : Math.max(0, 10 - Number(m[2]));
        const end = m[1] && m[2] ? Math.min(9, Number(m[2])) : 9;
        if (start > 9) return Promise.resolve(new Response(null, { status: 416 }));
        return Promise.resolve(
          new Response(file.slice(start, end + 1), {
            status: 206,
            headers: { 'content-range': `bytes ${String(start)}-${String(end)}/10` },
          }),
        );
      },
    );

  /** R2's: it throws for a range outside the object, `strict` also for one that runs past its end. */
  const r2 = (strict = false) => {
    const bucket: Partial<R2BucketLike> = {
      get: (k, options) => {
        if (k !== key) return Promise.resolve(null);
        const r = options?.range ?? { offset: 0 };
        const start = 'suffix' in r ? Math.max(0, 10 - r.suffix) : r.offset;
        const length = 'suffix' in r ? 10 - start : (r.length ?? 10 - start);
        if (start > 9 || length < 1 || (strict && start + length > 10)) {
          return Promise.reject(new Error('The requested range is not satisfiable (10039)'));
        }
        const body = bytes(file.slice(start, start + length));
        return Promise.resolve({
          size: 10,
          arrayBuffer: () => Promise.resolve(body.slice().buffer),
        });
      },
      head: (k) => Promise.resolve(k === key ? { size: 10 } : null),
    };
    return r2Store(bucket as R2BucketLike);
  };

  const onDisk = async () => {
    const store = folderStore(mkdtempSync(join(tmpdir(), 'daymark-part-')));
    await store.put(key, bytes(file), 'video/mp4');
    return store;
  };

  it.each([
    ['a folder', onDisk],
    ['S3', () => Promise.resolve(s3())],
    ['S3 ignoring the range', () => Promise.resolve(s3([], true))],
    ['R2', () => Promise.resolve(r2())],
    ['a strict R2', () => Promise.resolve(r2(true))],
  ])('reads a part from %s', async (_, make) => {
    const store = await make();
    const part = async (range: ByteRange) => text(await store.getPart(key, range));
    expect(await part({ start: 0, end: 1 })).toEqual({ body: '01', start: 0, size: 10 });
    expect(await part({ start: 7 })).toEqual({ body: '789', start: 7, size: 10 });
    expect(await part({ start: 8, end: 99 })).toEqual({ body: '89', start: 8, size: 10 });
    expect(await part({ suffix: 3 })).toEqual({ body: '789', start: 7, size: 10 });
    expect(await part({ suffix: 99 })).toEqual({ body: file, start: 0, size: 10 });
    for (const range of [{ start: 10 }, { suffix: 0 }, { start: 5, end: 2 }]) {
      expect(await part(range)).toEqual({ body: null, start: 0, size: 10 });
    }
    expect(await store.getPart('uploads/u1/none/960.mp4', { start: 0 })).toBeNull();
  });

  it('asks S3 for no more than the part', async () => {
    const seen: Request[] = [];
    await s3(seen).getPart(key, { start: 2, end: 5 });
    expect(seen.map((r) => r.headers.get('range'))).toEqual(['bytes=2-5']);
  });

  it('passes on what goes wrong in R2', async () => {
    const down = r2Store({
      get: () => Promise.reject(new Error('We encountered an internal error (10001)')),
      head: () => Promise.resolve({ size: 10 }),
    } as unknown as R2BucketLike);
    await expect(down.getPart(key, { start: 0, end: 1 })).rejects.toThrow(/10001/);
  });
});

describe('s3Store', () => {
  it('lists a folder page by page', async () => {
    const seen: URL[] = [];
    const pages = [
      '<ListBucketResult><Contents><Key>uploads/u1/a/640.webp</Key></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>n&amp;2</NextContinuationToken></ListBucketResult>',
      '<ListBucketResult><Contents><Key>uploads/u1/b/640.webp</Key><LastModified>2026-11-30T10:00:00.000Z</LastModified><Size>2048</Size></Contents><IsTruncated>false</IsTruncated></ListBucketResult>',
    ];
    const store = s3Store(
      {
        endpoint: 'http://storage:9000',
        bucket: 'daymark',
        region: 'us-east-1',
        accessKeyId: 'test-key',
        secretAccessKey: 'test-secret',
      },
      (input) => {
        seen.push(new URL((input as Request).url));
        return Promise.resolve(new Response(pages[seen.length - 1]));
      },
    );
    expect(await store.list('uploads/u1')).toEqual([
      'uploads/u1/a/640.webp',
      'uploads/u1/b/640.webp',
    ]);
    expect(seen[0]?.pathname).toBe('/daymark');
    expect(seen.length).toBe(2);
    seen.length = 0;
    expect(await store.sizes('uploads/u1')).toEqual([
      { key: 'uploads/u1/a/640.webp', size: 0, modified: 0 },
      { key: 'uploads/u1/b/640.webp', size: 2048, modified: Date.parse('2026-11-30T10:00:00Z') },
    ]);
    expect(seen[0]?.searchParams.get('prefix')).toBe('uploads/u1/');
    expect(seen[1]?.searchParams.get('continuation-token')).toBe('n&2');
  });

  it('signs path-style requests to the bucket', async () => {
    const seen: Request[] = [];
    const store = s3Store(
      {
        endpoint: 'http://storage:9000',
        bucket: 'daymark',
        region: 'us-east-1',
        accessKeyId: 'test-key',
        secretAccessKey: 'test-secret',
      },
      (input) => {
        seen.push(input as Request);
        return Promise.resolve(new Response(null, { status: 404 }));
      },
    );
    expect(await store.get('uploads/u1/a_b/640.webp')).toBeNull();
    expect(seen[0]?.url).toBe('http://storage:9000/daymark/uploads/u1/a_b/640.webp');
    expect(seen[0]?.headers.get('authorization')).toMatch(
      /^AWS4-HMAC-SHA256 Credential=test-key\//,
    );
  });

  it('creates its bucket when there is none', async () => {
    const seen: string[] = [];
    const store = s3Store(
      {
        endpoint: 'http://storage:9000',
        bucket: 'daymark',
        region: 'us-east-1',
        accessKeyId: 'k',
        secretAccessKey: 's',
      },
      (input) => {
        const req = input as Request;
        seen.push(`${req.method} ${req.url}`);
        return Promise.resolve(new Response(null, { status: req.method === 'HEAD' ? 404 : 200 }));
      },
    );
    await store.prepare();
    expect(seen).toEqual(['HEAD http://storage:9000/daymark', 'PUT http://storage:9000/daymark']);
  });

  it('says when waiting won’t help: keys that may not see the bucket', async () => {
    const options = {
      endpoint: 'http://storage:9000',
      bucket: 'daymark',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
    };
    const answer = (status: number) => () => Promise.resolve(new Response(null, { status }));
    await expect(s3Store(options, answer(403)).prepare()).rejects.toBeInstanceOf(StorageRefused);
    const busy = s3Store(options, answer(503)).prepare();
    await expect(busy).rejects.toThrow(/503/);
    await expect(busy).rejects.not.toBeInstanceOf(StorageRefused);
  });

  it('uses the bucket as a host name when asked', async () => {
    const seen: string[] = [];
    const store = s3Store(
      {
        endpoint: 'https://s3.example.com',
        bucket: 'pics',
        region: 'auto',
        accessKeyId: 'k',
        secretAccessKey: 's',
        virtualHosted: true,
      },
      (input) => {
        seen.push((input as Request).url);
        return Promise.resolve(new Response('x', { status: 200 }));
      },
    );
    await store.put('library/a/640.webp', bytes('x'), 'image/webp');
    expect(seen).toEqual(['https://pics.s3.example.com/library/a/640.webp']);
  });
});

describe('prepareImage', () => {
  it('stores upright WebP sizes without metadata, never enlarged', async () => {
    // 1600 × 900, tagged as rotated a quarter turn: upright it is 900 × 1600.
    const input = await sharp({
      create: { width: 1600, height: 900, channels: 3, background: '#a06070' },
    })
      .jpeg()
      .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'Test' } } })
      .toBuffer();
    const prepared = await prepareImage(new Uint8Array(input));
    expect([prepared.width, prepared.height]).toEqual([900, 1600]);
    const sizes = await Promise.all(prepared.variants.map((v) => sharp(v.body).metadata()));
    expect(sizes.map((m) => [m.format, m.width])).toEqual([
      ['webp', 640],
      ['webp', 900],
      ['webp', 900],
    ]);
    expect(sizes.every((m) => m.exif === undefined && (m.orientation ?? 1) === 1)).toBe(true);
  });

  it('refuses a file that is not an image', async () => {
    await expect(prepareImage(bytes('not an image'))).rejects.toBeInstanceOf(ImageError);
    // An iPhone's HEIC (M6): sharp has no decoder for it, so the answer says what to do.
    const heic = new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode('ftypheic'), 0, 0, 0, 0]);
    expect(looksLikeHeic(heic)).toBe(true);
    await expect(prepareImage(heic)).rejects.toThrow(/iPhone photo is in HEIC/);
  });

  it('names and picks sizes', () => {
    expect(variantKey('uploads/u/x', 1280)).toBe('uploads/u/x/1280.webp');
    expect([pickWidth(100), pickWidth(641), pickWidth(5000)]).toEqual([640, 1280, 2048]);
  });
});

describe('r2Store', () => {
  it('keeps the content type and deletes in batches', async () => {
    const objects = new Map<string, { body: Uint8Array; type: string }>();
    const calls: number[] = [];
    const store = r2Store({
      put: (key, value, options) => {
        objects.set(key, { body: value, type: options?.httpMetadata?.contentType ?? '' });
        return Promise.resolve(null);
      },
      get: (key) => {
        const o = objects.get(key);
        return Promise.resolve(
          o
            ? {
                size: o.body.length,
                arrayBuffer: () => Promise.resolve(o.body.slice().buffer),
                httpMetadata: { contentType: o.type },
              }
            : null,
        );
      },
      head: () => Promise.resolve(null),
      delete: (keys) => {
        const list = Array.isArray(keys) ? keys : [keys];
        calls.push(list.length);
        list.forEach((k) => objects.delete(k));
        return Promise.resolve();
      },
      list: ({ prefix, cursor }) => {
        const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
        const start = cursor ? Number(cursor) : 0;
        return Promise.resolve({
          objects: keys.slice(start, start + 1).map((key) => ({
            key,
            size: objects.get(key)?.body.length ?? 0,
            uploaded: new Date(5),
          })),
          truncated: start + 1 < keys.length,
          cursor: String(start + 1),
        });
      },
    });
    await store.put('uploads/a/1/640.webp', bytes('img'), 'image/webp');
    expect(await store.get('uploads/a/1/640.webp')).toEqual({
      body: bytes('img'),
      contentType: 'image/webp',
    });
    expect(await store.get('uploads/a/2/640.webp')).toBeNull();
    await store.put('uploads/a/3/640.webp', bytes('img'), 'image/webp');
    expect(await store.list('uploads/a')).toEqual(['uploads/a/1/640.webp', 'uploads/a/3/640.webp']);
    expect(await store.sizes('uploads/a')).toEqual([
      { key: 'uploads/a/1/640.webp', size: 3, modified: 5 },
      { key: 'uploads/a/3/640.webp', size: 3, modified: 5 },
    ]);
    await store.delete(Array.from({ length: 1001 }, (_, i) => `uploads/a/${String(i)}`));
    expect(calls).toEqual([1000, 1]);
    await expect(store.put('../x', bytes('x'), 'image/webp')).rejects.toThrow();
  });
});

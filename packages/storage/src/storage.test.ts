// Tests for the folder and S3 stores and preparing images.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { ImageError, looksLikeHeic, pickWidth, variantKey } from './images';
import { r2Store } from './r2';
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
                arrayBuffer: () => Promise.resolve(o.body.slice().buffer),
                httpMetadata: { contentType: o.type },
              }
            : null,
        );
      },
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

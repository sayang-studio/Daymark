// The object store interface, and its folder and S3-compatible stores.
import { mkdir, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { StorageKeySchema } from '@daymark/core';
import { AwsClient } from 'aws4fetch';

import { outside, partOf, rangeWithin, type ByteRange, type StoredPart } from './range';

/** Storage answered in a way waiting won't change, such as keys it refuses. */
export class StorageRefused extends Error {}

/**
 * A stored file's key, size in bytes and when it was written (milliseconds since 1970), for the
 * sweep of uploads nothing shows (M46); 0 when the store didn't say.
 */
export type StoredSize = { key: string; size: number; modified: number };

export type StoredObject = { body: Uint8Array<ArrayBuffer>; contentType: string };

/** Where image files live. Keys are checked with `StorageKeySchema`, so none leaves its store. */
export type ObjectStore = {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  /** The object, or `null` when there is none. */
  get(key: string): Promise<StoredObject | null>;
  /** A part of the object, reading no more than that where the store can; `null` when there is none. */
  getPart(key: string, range: ByteRange): Promise<StoredPart | null>;
  delete(keys: readonly string[]): Promise<void>;
  /** Every key under a folder such as `uploads/<owner id>`, in no particular order. */
  list(folder: string): Promise<string[]>;
  /** Every key under a folder with its size in bytes, for quotas (M38). */
  sizes(folder: string): Promise<StoredSize[]>;
  /** Makes sure there is somewhere to write: the folder or the bucket. */
  prepare(): Promise<void>;
};

const TYPES: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  avif: 'image/avif',
  mp4: 'video/mp4',
  webm: 'video/webm',
};
const typeOf = (key: string) =>
  TYPES[key.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

function checked(key: string): string {
  return StorageKeySchema.parse(key);
}

/** ENOTDIR: a key that runs on past a stored file (`…/640.webp/1280.webp`) is missing too. */
const isMissing = (err: unknown) =>
  ['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '');

/** Files in a folder on disk: the default, so a fresh install needs no other service. */
export function folderStore(root: string): ObjectStore {
  const base = resolve(root);
  const path = (key: string) => {
    const full = resolve(base, checked(key));
    if (!full.startsWith(base + sep)) throw new Error('Not a valid storage key');
    return full;
  };
  return {
    async put(key, body) {
      const file = path(key);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, body);
    },
    async get(key) {
      try {
        return { body: new Uint8Array(await readFile(path(key))), contentType: typeOf(key) };
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },
    async getPart(key, range) {
      const file = await open(path(key)).catch((err: unknown) => {
        if (isMissing(err)) return null;
        throw err;
      });
      if (!file) return null;
      try {
        const { size } = await file.stat();
        const at = rangeWithin(range, size);
        if (!at) return outside(size);
        const body = new Uint8Array(at.end - at.start + 1);
        // One read may give less than was asked for.
        let filled = 0;
        while (filled < body.length) {
          const { bytesRead } = await file.read(
            body,
            filled,
            body.length - filled,
            at.start + filled,
          );
          if (bytesRead === 0) throw new Error('A stored file ended before its size');
          filled += bytesRead;
        }
        return { body, start: at.start, size };
      } finally {
        await file.close();
      }
    },
    async delete(keys) {
      await Promise.all(keys.map((key) => rm(path(key), { force: true })));
    },
    async list(folder) {
      return (await this.sizes(folder)).map((f) => f.key);
    },
    async sizes(folder) {
      const dir = path(folder);
      try {
        const entries = await readdir(dir, { recursive: true, withFileTypes: true });
        const found = await Promise.all(
          entries
            .filter((e) => e.isFile())
            .map(async (e) => {
              const file = join(e.parentPath, e.name);
              // A file deleted since the listing is simply gone, not a reason to count nothing.
              const info = await stat(file).then(
                (s) => ({ size: s.size, modified: s.mtimeMs }),
                (err: unknown) => {
                  if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
                  throw err;
                },
              );
              return info === null
                ? null
                : { key: `${folder}/${relative(dir, file).split(sep).join('/')}`, ...info };
            }),
        );
        return found.filter((f) => f !== null);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw err;
      }
    },
    async prepare() {
      await mkdir(base, { recursive: true });
    },
  };
}

export type S3Options = {
  /** The service's address, such as `http://storage:9000` or `https://<account>.r2.cloudflarestorage.com`. */
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** `bucket.host/key` instead of `host/bucket/key`. Off by default, as RustFS and MinIO expect. */
  virtualHosted?: boolean;
};

const rangeHeader = (range: ByteRange) =>
  'suffix' in range
    ? `bytes=-${String(range.suffix)}`
    : `bytes=${String(range.start)}-${range.end === undefined ? '' : String(range.end)}`;

/** An S3-compatible bucket (RustFS, MinIO, R2, S3), spoken to with signed `fetch` requests. */
export function s3Store(options: S3Options, fetcher: typeof fetch = fetch): ObjectStore {
  const client = new AwsClient({
    accessKeyId: options.accessKeyId,
    secretAccessKey: options.secretAccessKey,
    region: options.region,
    service: 's3',
  });
  const endpoint = new URL(options.endpoint);
  const url = (key: string) => {
    const path = checked(key).split('/').map(encodeURIComponent).join('/');
    if (options.virtualHosted) {
      const u = new URL(endpoint);
      u.hostname = `${options.bucket}.${endpoint.hostname}`;
      u.pathname = `${endpoint.pathname.replace(/\/$/, '')}/${path}`;
      return u.href;
    }
    return new URL(`${endpoint.pathname.replace(/\/$/, '')}/${options.bucket}/${path}`, endpoint)
      .href;
  };
  const send = async (key: string, init: RequestInit) => {
    const request = await client.sign(url(key), init);
    return fetcher(request);
  };
  const bucketUrl = () => url('x').replace(/\/x$/, '');
  return {
    async put(key, body, contentType) {
      const res = await send(key, {
        method: 'PUT',
        body,
        headers: { 'content-type': contentType },
      });
      if (!res.ok) throw new Error(`Storage refused the upload (${String(res.status)})`);
    },
    async get(key) {
      const res = await send(key, { method: 'GET' });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Storage answered ${String(res.status)}`);
      return {
        body: new Uint8Array(await res.arrayBuffer()),
        contentType: res.headers.get('content-type') ?? typeOf(key),
      };
    },
    async getPart(key, range) {
      const res = await send(key, { method: 'GET', headers: { range: rangeHeader(range) } });
      if (res.status === 404) return null;
      if (res.status === 416) {
        // Only some services say how long the file is here.
        await res.body?.cancel();
        const head = await send(key, { method: 'HEAD' });
        if (head.status === 404) return null;
        if (!head.ok) throw new Error(`Storage answered ${String(head.status)}`);
        return outside(Number(head.headers.get('content-length') ?? 0));
      }
      if (!res.ok) throw new Error(`Storage answered ${String(res.status)}`);
      const body = new Uint8Array(await res.arrayBuffer());
      // A service may ignore the range and send the whole file.
      if (res.status !== 206) return partOf(body, range);
      const said = /^bytes (\d+)-\d+\/(\d+)$/.exec(res.headers.get('content-range') ?? '');
      if (!said) throw new Error('Storage didn’t say which part it sent');
      return { body, start: Number(said[1]), size: Number(said[2]) };
    },
    async delete(keys) {
      for (const key of keys) {
        const res = await send(key, { method: 'DELETE' });
        if (!res.ok && res.status !== 404)
          throw new Error(`Storage answered ${String(res.status)}`);
      }
    },
    async list(folder) {
      return (await this.sizes(folder)).map((f) => f.key);
    },
    async sizes(folder) {
      const files: StoredSize[] = [];
      let token: string | null = null;
      do {
        const u = new URL(bucketUrl());
        u.searchParams.set('list-type', '2');
        u.searchParams.set('prefix', `${checked(folder)}/`);
        if (token) u.searchParams.set('continuation-token', token);
        const res = await fetcher(await client.sign(u.href, { method: 'GET' }));
        if (!res.ok) throw new Error(`Storage answered ${String(res.status)}`);
        const xml = await res.text();
        for (const [entry = ''] of xml.matchAll(/<Contents>[\s\S]*?<\/Contents>/g)) {
          const key = /<Key>([^<]*)<\/Key>/.exec(entry)?.[1];
          if (key === undefined) continue;
          files.push({
            key: unescapeXml(key),
            size: Number(/<Size>(\d+)<\/Size>/.exec(entry)?.[1] ?? 0),
            modified:
              Date.parse(/<LastModified>([^<]*)<\/LastModified>/.exec(entry)?.[1] ?? '') || 0,
          });
        }
        token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
          ? unescapeXml(
              /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1] ?? '',
            ) || null
          : null;
      } while (token);
      return files;
    },
    // A fresh MinIO or RustFS has no bucket; create it rather than asking for a setup step.
    async prepare() {
      const head = await fetcher(await client.sign(bucketUrl(), { method: 'HEAD' }));
      if (head.ok) return;
      // Keys scoped to objects may not look at the bucket; uploads will show whether they work.
      if (head.status === 401 || head.status === 403) {
        throw new StorageRefused(`Storage won’t show the bucket (${String(head.status)})`);
      }
      if (head.status !== 404) throw new Error(`Storage answered ${String(head.status)}`);
      const made = await fetcher(await client.sign(bucketUrl(), { method: 'PUT' }));
      // 409: someone made it in between, which is just as good.
      if (!made.ok && made.status !== 409) {
        throw new StorageRefused(`Storage refused to create the bucket (${String(made.status)})`);
      }
    },
  };
}

/** The five entities S3 escapes in its XML answers. */
function unescapeXml(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}

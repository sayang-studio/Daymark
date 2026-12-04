import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

import { StorageKeySchema } from '@daymark/core';
import { AwsClient } from 'aws4fetch';

/** Storage answered in a way waiting won't change, such as keys it refuses. */
export class StorageRefused extends Error {}

export type StoredObject = { body: Uint8Array<ArrayBuffer>; contentType: string };

/** Where image files live. Keys are checked with `StorageKeySchema`, so none leaves its store. */
export type ObjectStore = {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  /** The object, or `null` when there is none. */
  get(key: string): Promise<StoredObject | null>;
  delete(keys: readonly string[]): Promise<void>;
  /** Makes sure there is somewhere to write: the folder or the bucket. */
  prepare(): Promise<void>;
};

const TYPES: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  avif: 'image/avif',
};
const typeOf = (key: string) =>
  TYPES[key.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

function checked(key: string): string {
  return StorageKeySchema.parse(key);
}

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
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
      }
    },
    async delete(keys) {
      await Promise.all(keys.map((key) => rm(path(key), { force: true })));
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
    async delete(keys) {
      for (const key of keys) {
        const res = await send(key, { method: 'DELETE' });
        if (!res.ok && res.status !== 404)
          throw new Error(`Storage answered ${String(res.status)}`);
      }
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

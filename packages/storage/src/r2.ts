// An object store on a Cloudflare R2 binding.
import { StorageKeySchema } from '@daymark/core';

import type { ObjectStore, StoredSize } from './store';

/** The part of a Cloudflare R2 bucket binding Daymark uses, so this package needs no Workers types. */
export type R2BucketLike = {
  put(
    key: string,
    value: Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<{
    arrayBuffer(): Promise<ArrayBuffer>;
    httpMetadata?: { contentType?: string };
  } | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options: { prefix: string; cursor?: string }): Promise<{
    objects: { key: string; size: number; uploaded: Date }[];
    truncated: boolean;
    cursor?: string;
  }>;
};

/** Images in an R2 bucket bound to the Worker: no keys or endpoint to configure. */
export function r2Store(bucket: R2BucketLike): ObjectStore {
  const checked = (key: string) => StorageKeySchema.parse(key);
  return {
    async put(key, body, contentType) {
      await bucket.put(checked(key), body, { httpMetadata: { contentType } });
    },
    async get(key) {
      const object = await bucket.get(checked(key));
      if (!object) return null;
      return {
        body: new Uint8Array(await object.arrayBuffer()),
        contentType: object.httpMetadata?.contentType ?? 'application/octet-stream',
      };
    },
    async delete(keys) {
      // R2 deletes up to 1000 keys a call.
      for (let i = 0; i < keys.length; i += 1000) {
        await bucket.delete(keys.slice(i, i + 1000).map(checked));
      }
    },
    async list(folder) {
      return (await this.sizes(folder)).map((f) => f.key);
    },
    async sizes(folder) {
      const files: StoredSize[] = [];
      let cursor: string | undefined;
      do {
        const page = await bucket.list({
          prefix: `${checked(folder)}/`,
          ...(cursor ? { cursor } : {}),
        });
        files.push(
          ...page.objects.map((o) => ({
            key: o.key,
            size: o.size,
            modified: o.uploaded.getTime(),
          })),
        );
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return files;
    },
    // The bucket exists with its binding.
    async prepare() {},
  };
}

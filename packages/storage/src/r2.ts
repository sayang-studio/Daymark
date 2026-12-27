// An object store on a Cloudflare R2 binding.
import { StorageKeySchema } from '@daymark/core';

import { outside, rangeWithin } from './range';
import type { ObjectStore, StoredSize } from './store';

/** The part of a Cloudflare R2 bucket binding Daymark uses, so this package needs no Workers types. */
export type R2BucketLike = {
  put(
    key: string,
    value: Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(
    key: string,
    options?: { range?: { offset: number; length?: number } | { suffix: number } },
  ): Promise<{
    arrayBuffer(): Promise<ArrayBuffer>;
    /** The whole object's, whatever range was asked for. */
    size: number;
    httpMetadata?: { contentType?: string };
  } | null>;
  head(key: string): Promise<{ size: number } | null>;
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
    async getPart(key, range) {
      const read = async (r: { offset: number; length?: number } | { suffix: number }) => {
        const object = await bucket.get(checked(key), { range: r });
        if (!object) return null;
        const body = new Uint8Array(await object.arrayBuffer());
        const start = 'suffix' in r ? object.size - body.length : r.offset;
        return { body, start, size: object.size };
      };
      try {
        return await read(
          'suffix' in range
            ? range
            : {
                offset: range.start,
                ...(range.end === undefined ? {} : { length: range.end - range.start + 1 }),
              },
        );
      } catch (error) {
        // R2 throws for a range outside the object: look at its size, and ask for what it has.
        const head = await bucket.head(checked(key));
        if (!head) return null;
        const at = rangeWithin(range, head.size);
        if (!at) return outside(head.size);
        // The range was fine, so it was something else.
        if (!('suffix' in range) && range.end === at.end) throw error;
        return read({ offset: at.start, length: at.end - at.start + 1 });
      }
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

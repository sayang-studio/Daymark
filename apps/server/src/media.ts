// Images: uploads by owners, the library admins keep, and `/media`, which serves both.

import { randomUUID } from 'node:crypto';

import {
  CollectionSchema,
  LibraryPatchSchema,
  StorageKeySchema,
  type ImageInput,
  type UploadedImage,
} from '@daymark/core';
import {
  addLibraryImage,
  deckById,
  deleteLibraryImage,
  getSettings,
  libraryHasKey,
  listLibrary,
  memberIds,
  updateLibraryImage,
  type Db,
  type User,
} from '@daymark/db';
import {
  ImageError,
  MAX_UPLOAD_BYTES,
  WIDTHS,
  pickWidth,
  variantKey,
  type ImagePreparer,
  type ObjectStore,
} from '@daymark/storage';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import { serially } from './auth';

type Env = { Variables: { user: User } };

/** Where a person's uploads live; they stay theirs whichever decks use them (M23). */
export const uploadFolder = (userId: string) => `uploads/${userId}`;

/**
 * Refuses an image list that points at an upload the person can't use or at a library image that
 * isn't there, so nobody can show files they don't have. On a deck (M23) a moment may use any
 * member's uploads, and keep any it already shows, such as a former member's.
 */
export function checkImageSources(
  db: Db,
  user: User,
  images: readonly ImageInput[] | undefined,
  deckId?: string,
) {
  const list = images ?? [];
  if (list.length === 0) return;
  let folders: string[] | null = null;
  let inUse: Set<string> | null = null;
  const mayUse = (key: string) => {
    if (key.startsWith(`${uploadFolder(user.id)}/`)) return true;
    if (!deckId) return false;
    folders ??= memberIds(db, deckId).map((id) => `${uploadFolder(id)}/`);
    if (folders.some((folder) => key.startsWith(folder))) return true;
    inUse ??= new Set(
      (deckById(db, deckId)?.events ?? []).flatMap((e) =>
        [...e.images, ...(e.memory?.images ?? [])].flatMap((i) =>
          i.source.kind === 'upload' ? [i.source.key] : [],
        ),
      ),
    );
    return inUse.has(key);
  };
  for (const { source } of list) {
    const ok =
      source.kind === 'url' ||
      (source.kind === 'upload' && mayUse(source.key)) ||
      (source.kind === 'library' && libraryHasKey(db, source.key));
    if (!ok) throw new HTTPException(400, { message: 'One of the images isn’t available to you' });
  }
}

const adminsOnly = (c: Context<Env>) => {
  if (c.get('user').role !== 'admin') throw new HTTPException(403, { message: 'Admins only' });
};

/** The `file` field of a multipart form, as bytes. */
async function uploadedFile(
  c: Context,
): Promise<{ bytes: Uint8Array; form: Record<string, unknown> }> {
  if (!c.req.header('content-type')?.toLowerCase().startsWith('multipart/form-data')) {
    throw new HTTPException(415, { message: 'Send the image as multipart/form-data' });
  }
  const form = await c.req.parseBody();
  const file = form.file;
  if (!(file instanceof File)) throw new HTTPException(400, { message: 'Choose an image' });
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new HTTPException(413, { message: 'The image is larger than 20 MB' });
  }
  return { bytes: await file.bytes(), form };
}

export type StoredImage = { key: string; width: number; height: number };
export type ImageSaver = (folder: string, bytes: Uint8Array) => Promise<StoredImage>;

/**
 * Resizes an image and stores its sizes under a new key in `folder`. Resizing is heavy: one image
 * at a time keeps memory flat on a small server, and a short queue keeps a burst of uploads from
 * holding many files in memory at once. `bulk` callers (an import) wait in line instead.
 */
export function imageSaver(
  store: ObjectStore | null,
  prepareImage: ImagePreparer | null,
): {
  save: ImageSaver;
  bulk: ImageSaver;
} {
  const oneAtATime = serially();
  let waiting = 0;
  const MAX_WAITING = 4;

  const run = async (folder: string, bytes: Uint8Array, queued: boolean) => {
    if (!store) throw new HTTPException(503, { message: 'Image storage is not configured' });
    if (!prepareImage) {
      throw new HTTPException(503, { message: 'This server can’t resize images' });
    }
    if (queued && waiting >= MAX_WAITING) {
      throw new HTTPException(429, { message: 'Daymark is busy with other images. Try again.' });
    }
    if (queued) waiting++;
    const prepared = await oneAtATime(() => prepareImage(bytes))
      .catch((err: unknown) => {
        if (err instanceof ImageError) throw new HTTPException(415, { message: err.message });
        throw err;
      })
      .finally(() => {
        if (queued) waiting--;
      });
    const key = `${folder}/${randomUUID()}`;
    try {
      await Promise.all(
        prepared.variants.map((v) => store.put(variantKey(key, v.width), v.body, 'image/webp')),
      );
    } catch (err) {
      await store.delete(WIDTHS.map((w) => variantKey(key, w))).catch(() => undefined);
      throw err;
    }
    return { key, width: prepared.width, height: prepared.height };
  };
  return {
    save: (folder, bytes) => run(folder, bytes, true),
    bulk: (folder, bytes) => run(folder, bytes, false),
  };
}

/** The API's image routes, mounted under `/api` behind sign-in. */
export function imageApi(db: Db, store: ObjectStore | null, save: ImageSaver): Hono<Env> {
  const api = new Hono<Env>();

  api.post('/images', async (c) => {
    if (!getSettings(db).imageSources.uploads) {
      throw new HTTPException(403, { message: 'Uploads are switched off on this server' });
    }
    const { bytes } = await uploadedFile(c);
    const { key, width, height } = await save(uploadFolder(c.get('user').id), bytes);
    const answer: UploadedImage = { source: { kind: 'upload', key }, width, height };
    return c.json(answer, 201);
  });

  // Everyone signed in may pick from the library while it is on; admins always see it.
  api.get('/library', (c) => {
    if (!getSettings(db).imageSources.library && c.get('user').role !== 'admin') {
      return c.json([]);
    }
    return c.json(listLibrary(db));
  });
  api.post('/library', async (c) => {
    adminsOnly(c);
    const { bytes, form } = await uploadedFile(c);
    const collection = CollectionSchema.safeParse(form.collection);
    const alt = z
      .string()
      .trim()
      .max(200)
      .optional()
      .safeParse(form.alt || undefined);
    if (!collection.success || !alt.success) {
      throw new HTTPException(400, { message: 'Name the collection (at most 60 characters)' });
    }
    const stored = await save('library', bytes);
    const image = addLibraryImage(db, {
      ...stored,
      collection: collection.data,
      ...(alt.data ? { alt: alt.data } : {}),
    });
    return c.json(image, 201);
  });
  api.patch('/library/:id', async (c) => {
    adminsOnly(c);
    const parsed = LibraryPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw new HTTPException(400, { message: 'Some fields are not valid' });
    const image = updateLibraryImage(db, c.req.param('id'), parsed.data);
    if (!image) throw new HTTPException(404, { message: 'Not found' });
    return c.json(image);
  });
  api.delete('/library/:id', async (c) => {
    adminsOnly(c);
    const image = deleteLibraryImage(db, c.req.param('id'));
    if (!image) throw new HTTPException(404, { message: 'Not found' });
    // Moments that used it fall back to their other images, or the gradient.
    await store?.delete(WIDTHS.map((w) => variantKey(image.key, w)));
    return c.body(null, 204);
  });

  return api;
}

/**
 * `GET /media/<key>?w=<width>`: the stored size closest above the width asked for (1280 when
 * none is). Keys are random, so a file is as private as the link to it.
 */
export function mediaRoute(store: ObjectStore | null) {
  return async (c: Context) => {
    let key: string;
    try {
      key = decodeURIComponent(c.req.path.slice('/media/'.length));
    } catch {
      return c.notFound();
    }
    const valid =
      StorageKeySchema.safeParse(key).success &&
      (key.startsWith('uploads/') || key.startsWith('library/'));
    if (!store || !valid) return c.notFound();
    const wanted = Number(c.req.query('w')) || 1280;
    const object = await store.get(variantKey(key, pickWidth(wanted)));
    if (!object) return c.notFound();
    c.header('Content-Type', object.contentType);
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(object.body);
  };
}

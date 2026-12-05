// Images: uploads by owners, the library admins keep, and `/media`, which serves both.

import { randomUUID } from 'node:crypto';

import {
  CollectionCreateSchema,
  CollectionPatchSchema,
  CollectionSchema,
  IdSchema,
  LibraryDeleteSchema,
  LibraryMoveSchema,
  LibraryPatchSchema,
  ReorderSchema,
  StorageKeySchema,
  type ImageInput,
  type UploadedImage,
} from '@daymark/core';
import {
  addLibraryImage,
  createCollection,
  deckById,
  deleteCollection,
  deleteLibraryImages,
  ensureCollection,
  getSettings,
  libraryHasKey,
  listCollections,
  listLibrary,
  memberIds,
  moveLibraryImages,
  reorderCollections,
  reorderLibraryImages,
  updateCollection,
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
  const libraryOff = (c: Context<Env>) =>
    !getSettings(db).imageSources.library && c.get('user').role !== 'admin';
  const json = async <S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> => {
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw new HTTPException(400, { message: 'Some fields are not valid' });
    return parsed.data;
  };
  const taken = () =>
    new HTTPException(409, { message: 'There is a collection with that name already' });
  const removeFiles = async (keys: readonly string[]) => {
    // Moments that used them fall back to their other images, or the gradient.
    await store?.delete(keys.flatMap((key) => WIDTHS.map((w) => variantKey(key, w))));
  };

  api.get('/library', (c) => c.json(libraryOff(c) ? [] : listLibrary(db)));
  api.get('/library/collections', (c) => c.json(libraryOff(c) ? [] : listCollections(db)));

  // Collections (M43): made first, then filled; admins only.
  api.post('/library/collections', async (c) => {
    adminsOnly(c);
    const made = createCollection(db, await json(c, CollectionCreateSchema));
    if (made === 'taken') throw taken();
    return c.json(made, 201);
  });
  api.put('/library/collections/order', async (c) => {
    adminsOnly(c);
    const { ids } = await json(c, ReorderSchema);
    if (!reorderCollections(db, ids)) {
      throw new HTTPException(400, { message: 'Send every collection exactly once' });
    }
    return c.body(null, 204);
  });
  api.patch('/library/collections/:id', async (c) => {
    adminsOnly(c);
    const updated = updateCollection(db, c.req.param('id'), await json(c, CollectionPatchSchema));
    if (updated === 'taken') throw taken();
    if (updated === 'cover') {
      throw new HTTPException(400, { message: 'The cover must be one of the collection’s images' });
    }
    if (!updated) throw new HTTPException(404, { message: 'Not found' });
    return c.json(updated);
  });
  api.put('/library/collections/:id/order', async (c) => {
    adminsOnly(c);
    const { ids } = await json(c, ReorderSchema);
    if (!reorderLibraryImages(db, c.req.param('id'), ids)) {
      throw new HTTPException(400, { message: 'Send every image of the collection exactly once' });
    }
    return c.body(null, 204);
  });
  // A collection holding images goes only with `?moveTo=<collection>`, where they move first.
  api.delete('/library/collections/:id', (c) => {
    adminsOnly(c);
    const moveTo = c.req.query('moveTo');
    if (moveTo !== undefined && !IdSchema.safeParse(moveTo).success) {
      throw new HTTPException(400, { message: 'Choose where its images go' });
    }
    const done = deleteCollection(db, c.req.param('id'), moveTo);
    if (done === 'not-found') throw new HTTPException(404, { message: 'Not found' });
    if (done === 'not-empty') {
      throw new HTTPException(409, { message: 'Move its images to another collection first' });
    }
    if (done === 'bad-target') {
      throw new HTTPException(400, { message: 'Choose another collection for its images' });
    }
    return c.body(null, 204);
  });

  api.post('/library/move', async (c) => {
    adminsOnly(c);
    const { ids, collectionId } = await json(c, LibraryMoveSchema);
    if (!moveLibraryImages(db, ids, collectionId)) {
      throw new HTTPException(404, { message: 'Not found' });
    }
    return c.body(null, 204);
  });
  api.post('/library/delete', async (c) => {
    adminsOnly(c);
    const { ids } = await json(c, LibraryDeleteSchema);
    const removed = deleteLibraryImages(db, ids);
    await removeFiles(removed.map((i) => i.key));
    return c.json({ deleted: removed.map((i) => i.id) });
  });

  // An image goes into a collection by `collectionId`, or by `collection` name, which makes
  // the collection when there is none (scripts such as the library-images skill).
  api.post('/library', async (c) => {
    adminsOnly(c);
    const { bytes, form } = await uploadedFile(c);
    const id = IdSchema.optional().safeParse(form.collectionId || undefined);
    const name = CollectionSchema.optional().safeParse(form.collection || undefined);
    const alt = z
      .string()
      .trim()
      .max(200)
      .optional()
      .safeParse(form.alt || undefined);
    if (!id.success || !name.success || !alt.success || (!id.data && !name.data)) {
      throw new HTTPException(400, {
        message: 'Choose a collection (or name one, at most 60 characters)',
      });
    }
    if (id.data && !listCollections(db).some((x) => x.id === id.data)) {
      throw new HTTPException(404, { message: 'No such collection' });
    }
    const stored = await save('library', bytes);
    const collectionId = id.data ?? ensureCollection(db, name.data ?? '').id;
    const image = addLibraryImage(db, {
      ...stored,
      collectionId,
      ...(alt.data ? { alt: alt.data } : {}),
    });
    if (!image) {
      // The collection went while the image was resized.
      await removeFiles([stored.key]);
      throw new HTTPException(404, { message: 'No such collection' });
    }
    return c.json(image, 201);
  });
  api.patch('/library/:id', async (c) => {
    adminsOnly(c);
    const { collection, ...patch } = await json(c, LibraryPatchSchema);
    if (collection !== undefined && patch.collectionId === undefined) {
      patch.collectionId = ensureCollection(db, collection).id;
    }
    const image = updateLibraryImage(db, c.req.param('id'), patch);
    if (image === 'collection') throw new HTTPException(404, { message: 'No such collection' });
    if (!image) throw new HTTPException(404, { message: 'Not found' });
    return c.json(image);
  });
  api.delete('/library/:id', async (c) => {
    adminsOnly(c);
    const [image] = deleteLibraryImages(db, [c.req.param('id')]);
    if (!image) throw new HTTPException(404, { message: 'Not found' });
    await removeFiles([image.key]);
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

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
  VIDEO_SIZES,
  type ImageInput,
  type UploadedImage,
  type Video,
} from '@daymark/core';
import {
  addLibraryImage,
  createCollection,
  deckById,
  deleteCollection,
  deleteLibraryImages,
  ensureCollection,
  getSettings,
  getSweptAt,
  getUser,
  libraryHasKey,
  listCollections,
  listLibrary,
  memberIds,
  moveLibraryImages,
  reorderCollections,
  reorderLibraryImages,
  setSweptAt,
  updateCollection,
  updateLibraryImage,
  type Db,
  uploadKeysInUse,
  type User,
} from '@daymark/db';
import {
  ImageError,
  MAX_UPLOAD_BYTES,
  MAX_VIDEO_BYTES,
  VIDEO_TYPES,
  VideoError,
  WIDTHS,
  pickVideoSize,
  pickWidth,
  variantKey,
  videoKey,
  videoKeys,
  type ImagePreparer,
  type ByteRange,
  type ObjectStore,
  type PreparedImage,
  type VideoFormat,
  type VideoPreparer,
  type VideoSize,
} from '@daymark/storage';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import { serially } from './auth';
import type { QuotaGuard } from './moderation';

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
    const deck = deckById(db, deckId);
    inUse ??= new Set(
      [
        ...(deck?.images ?? []),
        ...(deck?.events ?? []).flatMap((e) => [...e.images, ...(e.memory?.images ?? [])]),
      ].flatMap((i) => (i.source.kind === 'upload' ? [i.source.key] : [])),
    );
    return inUse.has(key);
  };
  for (const { source, video } of list) {
    if (video && source.kind !== 'upload') {
      throw new HTTPException(400, { message: 'Only an uploaded photograph can have a video' });
    }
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
  const form = await multipart(c);
  return { bytes: await fileField(form, 'file', MAX_UPLOAD_BYTES, 'image'), form };
}

async function multipart(c: Context): Promise<Record<string, unknown>> {
  if (!c.req.header('content-type')?.toLowerCase().startsWith('multipart/form-data')) {
    throw new HTTPException(415, { message: 'Send the file as multipart/form-data' });
  }
  return c.req.parseBody();
}

async function fileField(
  form: Record<string, unknown>,
  name: string,
  max: number,
  what: 'image' | 'video',
): Promise<Uint8Array> {
  const file = form[name];
  if (!(file instanceof File))
    throw new HTTPException(400, {
      message: `Choose ${what === 'image' ? 'an image' : 'a video'}`,
    });
  if (file.size > max) {
    throw new HTTPException(413, {
      message: `The ${what} is larger than ${String(max / 1024 / 1024)} MB`,
    });
  }
  return file.bytes();
}

export type StoredImage = { key: string; width: number; height: number };
/**
 * Called with how many bytes an image's files will take, before any is written; it throws to
 * refuse them (a quota, M38).
 */
export type Allowance = (bytes: number) => Promise<void>;
export type ImageSaver = (
  folder: string,
  bytes: Uint8Array,
  allow?: Allowance,
) => Promise<StoredImage>;
export type StoredVideo = StoredImage & { video: Video };
/**
 * Stores a clip's sizes and its poster under a new key in `folder` (M27). A Live Photo brings its
 * `still`, which becomes the poster when it can be read; otherwise a frame of the clip is.
 */
export type VideoSaver = (
  folder: string,
  bytes: Uint8Array,
  kind: Video['kind'],
  still?: Uint8Array,
  allow?: Allowance,
) => Promise<StoredVideo>;

/** Every stored file of an image: its WebP sizes, and a video's sizes beside them. */
export const storedKeys = (key: string) => [
  ...WIDTHS.map((w) => variantKey(key, w)),
  ...videoKeys(key),
];

/**
 * Resizes an image and stores its sizes under a new key in `folder`. Resizing is heavy: one image
 * at a time keeps memory flat on a small server, and a short queue keeps a burst of uploads from
 * holding many files in memory at once. `bulk` callers (an import) wait in line instead.
 */
export function imageSaver(
  store: ObjectStore | null,
  prepareImage: ImagePreparer | null,
  prepareVideo: VideoPreparer | null = null,
): {
  save: ImageSaver;
  bulk: ImageSaver;
  video: VideoSaver | null;
} {
  const oneAtATime = serially();
  let waiting = 0;
  const MAX_WAITING = 4;

  const ready = () => {
    if (!store) throw new HTTPException(503, { message: 'Image storage is not configured' });
    if (!prepareImage) {
      throw new HTTPException(503, { message: 'This server can’t resize images' });
    }
    return { store, prepareImage };
  };
  /** Runs heavy work in line, one at a time; a queued caller is turned away when many wait. */
  const inLine = async <T>(work: () => Promise<T>, queued: boolean): Promise<T> => {
    if (queued && waiting >= MAX_WAITING) {
      throw new HTTPException(429, { message: 'Daymark is busy with other images. Try again.' });
    }
    if (queued) waiting++;
    return oneAtATime(work)
      .catch((err: unknown) => {
        if (err instanceof ImageError || err instanceof VideoError) {
          throw new HTTPException(415, { message: err.message });
        }
        throw err;
      })
      .finally(() => {
        if (queued) waiting--;
      });
  };
  /** Writes every file under a new key, or none of them. */
  const putAll = async (
    folder: string,
    image: PreparedImage,
    clips: { key: (key: string) => string; body: Uint8Array; type: string }[] = [],
    allow?: Allowance,
  ) => {
    const { store: s } = ready();
    await allow?.(
      image.variants.reduce((n, v) => n + v.body.length, 0) +
        clips.reduce((n, clip) => n + clip.body.length, 0),
    );
    const key = `${folder}/${randomUUID()}`;
    try {
      await Promise.all([
        ...image.variants.map((v) => s.put(variantKey(key, v.width), v.body, 'image/webp')),
        ...clips.map((clip) => s.put(clip.key(key), clip.body, clip.type)),
      ]);
    } catch (err) {
      await s.delete(storedKeys(key)).catch(() => undefined);
      throw err;
    }
    return { key, width: image.width, height: image.height };
  };

  const run = async (folder: string, bytes: Uint8Array, queued: boolean, allow?: Allowance) => {
    const { prepareImage: prepare } = ready();
    return putAll(folder, await inLine(() => prepare(bytes), queued), [], allow);
  };
  const video: VideoSaver | null = prepareVideo
    ? async (folder, bytes, kind, still, allow) => {
        const { prepareImage: prepare } = ready();
        const { clip, poster } = await inLine(async () => {
          const clip = await prepareVideo(bytes, kind);
          // A Live Photo's own still is the better poster, when sharp or Images can read it
          // (an iPhone's HEIC often can't be): else the frame the clip gave.
          const own = still ? await prepare(still).catch(() => null) : null;
          return { clip, poster: own ?? (await prepare(clip.poster)) };
        }, true);
        const stored = await putAll(
          folder,
          poster,
          clip.renditions.map((r) => ({
            key: (key: string) => videoKey(key, r.size, r.format),
            body: r.body,
            type: VIDEO_TYPES[r.format],
          })),
          allow,
        );
        return {
          ...stored,
          video: {
            kind,
            seconds: Math.round(clip.seconds * 10) / 10,
            sizes: [...new Set(clip.renditions.map((r) => r.size))],
            formats: [...new Set(clip.renditions.map((r) => r.format))],
          },
        };
      }
    : null;
  return {
    save: (folder, bytes, allow) => run(folder, bytes, true, allow),
    bulk: (folder, bytes, allow) => run(folder, bytes, false, allow),
    video,
  };
}

/** The API's image routes, mounted under `/api` behind sign-in. */
export function imageApi(
  db: Db,
  store: ObjectStore | null,
  save: ImageSaver,
  saveVideo: VideoSaver | null = null,
  quotas: QuotaGuard | null = null,
): Hono<Env> {
  const api = new Hono<Env>();
  /** A person's quota (M38), checked by count before the work and by bytes before writing. */
  const within = async (user: User, what: 'photo' | 'video'): Promise<Allowance | undefined> => {
    if (!quotas) return undefined;
    await quotas.check(user, { [what]: true });
    return (bytes) => quotas.check(user, { bytes, file: what });
  };

  // A short clip, or a Live Photo's clip with its still, as a moment's moving background (M27).
  api.post('/videos', async (c) => {
    if (!getSettings(db).imageSources.uploads) {
      throw new HTTPException(403, { message: 'Uploads are switched off on this server' });
    }
    if (!saveVideo) {
      throw new HTTPException(503, { message: 'This server can’t prepare videos' });
    }
    const form = await multipart(c);
    const bytes = await fileField(form, 'file', MAX_VIDEO_BYTES, 'video');
    const still =
      form.still instanceof File
        ? await fileField(form, 'still', MAX_UPLOAD_BYTES, 'image')
        : undefined;
    const kind = form.kind === 'live' || (form.kind === undefined && still) ? 'live' : 'loop';
    const allow = await within(c.get('user'), 'video');
    const stored = await saveVideo(uploadFolder(c.get('user').id), bytes, kind, still, allow);
    const answer: UploadedImage = {
      source: { kind: 'upload', key: stored.key },
      width: stored.width,
      height: stored.height,
      video: stored.video,
    };
    return c.json(answer, 201);
  });

  api.post('/images', async (c) => {
    if (!getSettings(db).imageSources.uploads) {
      throw new HTTPException(403, { message: 'Uploads are switched off on this server' });
    }
    const { bytes } = await uploadedFile(c);
    const allow = await within(c.get('user'), 'photo');
    const { key, width, height } = await save(uploadFolder(c.get('user').id), bytes, allow);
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
 * none is). Keys are random, so a file is as private as the link to it. With `f=mp4` or `f=webm`
 * it is the image's video (M27), whose longest side `w` is, in parts as the browser asks.
 */
export function mediaRoute(store: ObjectStore | null, db: Db) {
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
    // A disabled account's photographs go dark at their address too, not only in its decks.
    const owner = key.startsWith('uploads/') ? key.split('/')[1] : undefined;
    if (owner !== undefined && getUser(db, owner)?.disabled) return c.notFound();
    const format = c.req.query('f');
    if (format !== undefined) {
      if (format !== 'mp4' && format !== 'webm') return c.notFound();
      return serveVideo(c, store, key, format);
    }
    const wanted = Number(c.req.query('w')) || 1280;
    const object = await store.get(variantKey(key, pickWidth(wanted)));
    if (!object) return c.notFound();
    c.header('Content-Type', object.contentType);
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(object.body);
  };
}

/** A video's stored size nearest the one asked for; the other when only it was made. */
async function serveVideo(c: Context, store: ObjectStore, key: string, format: VideoFormat) {
  const wanted = Number(c.req.query('w')) || VIDEO_SIZES[0];
  const first = pickVideoSize(wanted, VIDEO_SIZES) ?? VIDEO_SIZES[0];
  const files = [first, ...VIDEO_SIZES.filter((size) => size !== first)].map((size) =>
    videoKey(key, size as VideoSize, format),
  );
  const headers = () => {
    c.header('Content-Type', VIDEO_TYPES[format]);
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Accept-Ranges', 'bytes');
  };
  const range = byteRange(c.req.header('range'));
  if (!range) {
    for (const file of files) {
      const object = await store.get(file);
      if (!object) continue;
      headers();
      return c.body(object.body);
    }
    return c.notFound();
  }
  // Safari plays a video only from a server that answers for parts of it.
  for (const file of files) {
    const part = await store.getPart(file, range);
    if (!part) continue;
    headers();
    if (!part.body) {
      c.header('Content-Range', `bytes */${String(part.size)}`);
      c.header('Cache-Control', 'no-store');
      return c.body(null, 416);
    }
    const end = part.start + part.body.length - 1;
    c.header('Content-Range', `bytes ${String(part.start)}-${String(end)}/${String(part.size)}`);
    return c.body(part.body, 206);
  }
  return c.notFound();
}

/** One `Range: bytes=…` part as a browser asks for it: null for the whole file. */
export function byteRange(header: string | undefined): ByteRange | null {
  const match = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
  if (!match) return null;
  const [, from = '', to = ''] = match;
  // Storage is asked with these numbers: keep an absurd one a plain integer.
  const int = (digits: string) => Math.min(Number(digits), Number.MAX_SAFE_INTEGER);
  if (from !== '') return { start: int(from), ...(to === '' ? {} : { end: int(to) }) };
  return to === '' ? null : { suffix: int(to) };
}

/** Deletes the stored sizes of guests' photographs; a failure is logged, the rows are gone. */
export async function removeFiles(db: Db, store: ObjectStore | null, keys: readonly string[]) {
  // Called once the rows are gone; a copy of the deck or moment may still show the same files.
  const used = uploadKeysInUse(db, keys);
  const gone = keys.filter((key) => !used.has(key));
  if (!store || gone.length === 0) return;
  await store.delete(gone.flatMap(storedKeys)).catch((error: unknown) => {
    console.error(
      `Couldn’t delete photos from guests: ${error instanceof Error ? error.message : 'error'}`,
    );
  });
}

/** Uploads nothing shows are looked for once a day. */
export const SWEEP_EVERY = 24 * 3600_000;

/**
 * The sweep on Node, asked for often and run once a day: the last one is remembered in the
 * database, so a server restarted every few hours still sweeps. Only a sweep that worked is
 * remembered, so a failed one is tried again at the next ask. Returns whether it ran.
 */
export async function sweepWhenDue(db: Db, store: ObjectStore, now: number): Promise<boolean> {
  const last = getSweptAt(db);
  // A time to come was written while the clock was wrong: it must not hold the sweep back.
  if (last <= now && last + SWEEP_EVERY > now) return false;
  await sweepUploads(db, store, now);
  setSweptAt(db, now);
  return true;
}

/** How long an upload nothing shows is kept: an undo, a copy or a moment being made may still. */
export const UPLOAD_GRACE_MS = 7 * 24 * 3600_000;

/**
 * Deletes the uploads no moment, deck or guest's photo points at any more, once every file of
 * one is older than `UPLOAD_GRACE_MS` (M46): dropped photographs, deleted decks and a guest's
 * photo outliving its uploader's account otherwise stay in storage, and in its owner's quota,
 * for good. A file whose store gives no time is kept. Returns how many uploads went.
 */
export async function sweepUploads(db: Db, store: ObjectStore, now: number): Promise<number> {
  const uploads = new Map<string, { keys: string[]; newest: number }>();
  for (const file of await store.sizes('uploads')) {
    // `uploads/<owner>/<id>/<size>.<ext>`: the upload is the first three parts.
    const parts = file.key.split('/');
    if (parts.length < 4) continue;
    const id = parts.slice(0, 3).join('/');
    const upload = uploads.get(id) ?? { keys: [], newest: 0 };
    upload.keys.push(file.key);
    upload.newest = file.modified > 0 ? Math.max(upload.newest, file.modified) : Infinity;
    uploads.set(id, upload);
  }
  const old = [...uploads].filter(([, u]) => u.newest < now - UPLOAD_GRACE_MS).map(([id]) => id);
  // Looked up a few dozen at a time inside, which a Durable Object's SQLite can bind.
  const used = uploadKeysInUse(db, old);
  const gone = old.filter((id) => !used.has(id));
  if (gone.length === 0) return 0;
  await store.delete(gone.flatMap((id) => uploads.get(id)?.keys ?? []));
  return gone.length;
}

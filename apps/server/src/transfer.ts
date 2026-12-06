// Deck export and import: a ZIP with `deck.json` (the versioned export document from
// `@daymark/core`) and the deck's uploaded and library photographs in `images/`.

import {
  exportDeck,
  parseDeckExport,
  unzip,
  zip,
  ZipError,
  type Deck,
  type ExportImage,
  type ExportVideoFile,
  type Image,
  type ImageInput,
  type ZipEntry,
} from '@daymark/core';
import {
  getDeck,
  getSettings,
  importDeck,
  type Db,
  type EventValues,
  type User,
} from '@daymark/db';
import {
  VIDEO_TYPES,
  WIDTHS,
  MAX_VIDEO_BYTES,
  containerOf,
  variantKey,
  videoKey,
  type ObjectStore,
} from '@daymark/storage';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

import { requireRole } from './members';
import { storedKeys, uploadFolder, type ImageSaver } from './media';
import type { QuotaGuard } from './moderation';

type Env = { Variables: { user: User } };

/** The largest export Daymark takes in, and the most photographs one import stores. */
export const MAX_IMPORT_BYTES = 100 * 1024 * 1024;
export const MAX_IMPORT_IMAGES = 400;
const LIMITS = { maxEntries: 2500, maxBytes: 200 * 1024 * 1024 };

const LARGEST_FIRST = [...WIDTHS].reverse();

/** A file name for the download: the deck's name, kept to letters, digits and dashes. */
export function exportFileName(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${base || 'deck'}.daymark.zip`;
}

/**
 * The deck as a ZIP. A photograph whose file is gone from storage is left out; a video whose
 * files are gone leaves its poster as a still.
 */
export async function exportArchive(
  deck: Deck,
  store: ObjectStore | null,
  now: Date,
): Promise<Uint8Array<ArrayBuffer>> {
  const files: ZipEntry[] = [];
  const fileOfKey = new Map<string, string>();
  const videoOfKey = new Map<string, ExportVideoFile[]>();
  const everyImage = [
    ...(deck.images ?? []),
    ...deck.events.flatMap((event) => [...event.images, ...(event.memory?.images ?? [])]),
  ];
  for (const image of everyImage) {
    const { source } = image;
    if (source.kind === 'url' || fileOfKey.has(source.key) || !store) continue;
    for (const width of LARGEST_FIRST) {
      const object = await store.get(variantKey(source.key, width));
      if (object) {
        const file = `images/${String(files.length + 1)}.webp`;
        files.push({ name: file, data: object.body });
        fileOfKey.set(source.key, file);
        break;
      }
    }
    if (!image.video || !fileOfKey.has(source.key)) continue;
    const clips: ExportVideoFile[] = [];
    for (const size of image.video.sizes) {
      for (const format of image.video.formats) {
        const object = await store.get(videoKey(source.key, size, format));
        if (!object) continue;
        const file = `images/${String(files.length + 1)}.${format}`;
        files.push({ name: file, data: object.body });
        clips.push({ size, format, file });
      }
    }
    videoOfKey.set(source.key, clips);
  }
  const present = (image: Image) => image.source.kind === 'url' || fileOfKey.has(image.source.key);
  const kept: Deck = {
    ...deck,
    ...(deck.images ? { images: deck.images.filter(present) } : {}),
    events: deck.events.map((event) => ({
      ...event,
      images: event.images.filter(present),
      ...(event.memory
        ? { memory: { ...event.memory, images: event.memory.images.filter(present) } }
        : {}),
    })),
  };
  const doc = exportDeck(
    kept,
    (image) => (image.source.kind === 'url' ? '' : (fileOfKey.get(image.source.key) ?? '')),
    now.toISOString(),
    (image) => (image.source.kind === 'url' ? [] : (videoOfKey.get(image.source.key) ?? [])),
  );
  const json = new TextEncoder().encode(JSON.stringify(doc, null, 2));
  return zip([{ name: 'deck.json', data: json }, ...files]);
}

/** Export and import, mounted under `/api` behind sign-in. */
export function transferApi(
  db: Db,
  store: ObjectStore | null,
  save: ImageSaver,
  quotas: QuotaGuard | null = null,
): Hono<Env> {
  const api = new Hono<Env>();

  // Editors and owners may take a copy away; an export carries no members (M23).
  api.get('/decks/:deck/export', async (c) => {
    requireRole(db, c, 'editor');
    const deck = getDeck(db, c.get('user').id, c.req.param('deck'));
    if (!deck) throw new HTTPException(404, { message: 'Not found' });
    const archive = await exportArchive(deck, store, new Date());
    c.header('Content-Type', 'application/zip');
    c.header('Content-Disposition', `attachment; filename="${exportFileName(deck.name)}"`);
    c.header('Cache-Control', 'no-store');
    return c.body(archive);
  });

  api.post('/decks/import', async (c) => {
    const user = c.get('user');
    // A new deck, and each of its files, count against the importer's quota (M38).
    await quotas?.check(user, { deck: true });
    // Each photograph counts one, as an upload would; a clip counts its moment as one video.
    const allow = quotas
      ? (n: number) => quotas.check(user, { bytes: n, photo: true, file: 'photo' })
      : undefined;
    const allowClip = quotas
      ? (n: number, first: boolean) => quotas.check(user, { bytes: n, video: first, file: 'video' })
      : undefined;
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    // Unpack only what the deck names: first `deck.json`, then its photographs.
    const open = async (pick: (name: string) => boolean) => {
      try {
        return await unzip(bytes, LIMITS, pick);
      } catch (error) {
        if (error instanceof ZipError) {
          throw new HTTPException(400, { message: `Choose a Daymark export: ${error.message}.` });
        }
        throw error;
      }
    };
    const json = (await open((name) => name === 'deck.json')).get('deck.json');
    let raw: unknown;
    try {
      raw = json ? JSON.parse(new TextDecoder().decode(json)) : null;
    } catch {
      raw = null;
    }
    const parsed = parseDeckExport(raw);
    if (!parsed.ok) throw new HTTPException(400, { message: parsed.error });
    const doc = parsed.value.deck;

    const all = [
      ...(doc.images ?? []),
      ...doc.events.flatMap((e) => [...e.images, ...(e.memory?.images ?? [])]),
    ];
    const wanted = new Set(all.flatMap((i) => (i.source.kind === 'file' ? [i.source.file] : [])));
    // A video's files come along when its poster does (M27).
    const clips = new Set(
      all.flatMap((i) =>
        i.source.kind === 'file' ? (i.video?.files ?? []).map((f) => f.file) : [],
      ),
    );
    if (wanted.size > 0 && !getSettings(db).imageSources.uploads) {
      throw new HTTPException(403, {
        message: 'This deck has photographs to upload, and uploads are switched off here.',
      });
    }
    if (wanted.size > MAX_IMPORT_IMAGES) {
      throw new HTTPException(413, {
        message: `A deck can bring at most ${String(MAX_IMPORT_IMAGES)} photographs.`,
      });
    }
    const files = await open((name) => wanted.has(name) || clips.has(name));
    // Each file once, in the importer's own upload folder; undone if anything fails.
    const keyOfFile = new Map<string, string>();
    try {
      for (const file of wanted) {
        const data = files.get(file);
        if (!data) continue;
        keyOfFile.set(file, (await save(uploadFolder(user.id), data, allow)).key);
      }
      // The clips go in as they are, beside their poster: no ffmpeg needed to import one.
      const videoOfKey = new Map<string, ImageInput['video']>();
      for (const i of all) {
        if (i.source.kind !== 'file' || !i.video) continue;
        const key = keyOfFile.get(i.source.file);
        if (!key || videoOfKey.has(key) || !store) continue;
        const kept = [];
        for (const clip of i.video.files) {
          const data = files.get(clip.file);
          if (!data || data.byteLength > MAX_VIDEO_BYTES || containerOf(data) !== clip.format) {
            continue;
          }
          await allowClip?.(data.byteLength, kept.length === 0);
          await store.put(videoKey(key, clip.size, clip.format), data, VIDEO_TYPES[clip.format]);
          kept.push(clip);
        }
        if (kept.length > 0) {
          videoOfKey.set(key, {
            kind: i.video.kind,
            seconds: i.video.seconds,
            sizes: [...new Set(kept.map((c) => c.size))],
            formats: [...new Set(kept.map((c) => c.format))],
          });
        }
      }
      const image = (i: ExportImage): ImageInput[] => {
        const details = {
          ...(i.focus ? { focus: i.focus } : {}),
          ...(i.alt ? { alt: i.alt } : {}),
          ...(i.credit ? { credit: i.credit } : {}),
        };
        if (i.source.kind === 'url') {
          return [{ source: { kind: 'url', url: i.source.url }, ...details }];
        }
        const key = keyOfFile.get(i.source.file);
        const video = key ? videoOfKey.get(key) : undefined;
        return key
          ? [{ source: { kind: 'upload', key }, ...details, ...(video ? { video } : {}) }]
          : [];
      };
      const events: EventValues[] = doc.events.map(({ images, memory, ...event }) => ({
        ...event,
        images: images.flatMap(image),
        ...(memory ? { memory: { ...memory, images: memory.images.flatMap(image) } } : {}),
      }));
      const deck = importDeck(db, user.id, {
        ...doc,
        images: (doc.images ?? []).flatMap(image),
        events,
      });
      return c.json(deck, 201);
    } catch (error) {
      await store?.delete([...keyOfFile.values()].flatMap(storedKeys)).catch(() => undefined);
      throw error;
    }
  });

  return api;
}

// Photographs from guests (M33): people signed in to this Daymark add photographs to a deck's
// moment, while the instance and the deck allow it, from an upload page in the management app.
// Each one is resized and re-encoded like an owner's upload (no metadata kept), stored in the
// deck maker's folder so it counts against their quota (M38), and waits for an owner or editor in
// the guest book's queue (M32) before it joins the moment. A covered moment (M25) takes none.
import { GUEST_PHOTO_CAPTION_MAX, guestPhotosFor, type GuestPhotoPage } from '@daymark/core';
import {
  addGuestPost,
  getSettings,
  getUser,
  guestPhotoCounts,
  deleteGuestPost,
  guestPostById,
  listMembers,
  myGuestPhotos,
  type Db,
  type User,
} from '@daymark/db';
import { MAX_UPLOAD_BYTES, type ObjectStore } from '@daymark/storage';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';

import { openMoments, type GuestAccess } from './guestbook';
import { limiter } from './limits';
import { removeFiles, uploadFolder, type ImageSaver } from './media';
import type { QuotaGuard } from './moderation';

type Env = { Variables: { user: User } };

/** Photographs one person may add in ten minutes, and keep on one deck, waiting or in all. */
export const PHOTOS_PER_10_MIN = 20;
export const MAX_PHOTOS_WAITING = 10;
export const MAX_PHOTOS_PER_DECK = 30;

const notFound = () => new HTTPException(404, { message: 'Not found' });

export function guestPhotoApi({
  db,
  now,
  access,
  save,
  store,
  quotas,
}: {
  db: Db;
  now: () => number;
  access: GuestAccess;
  save: ImageSaver;
  store: ObjectStore | null;
  quotas: QuotaGuard | null;
}) {
  const uploads = limiter(PHOTOS_PER_10_MIN, 10 * 60_000);

  /** The deck and moment an upload is for, or 404: closed, covered, hidden or not chosen. */
  const target = async (c: Context, eventId: string) => {
    const seen = await access(c);
    if (!seen || !guestPhotosFor(seen.deck, getSettings(db), eventId)) throw notFound();
    if (!openMoments(db, seen.deck, now()).includes(eventId)) throw notFound();
    const event = seen.deck.events.find((e) => e.id === eventId);
    if (!event) throw notFound();
    return { deck: seen.deck, event };
  };

  const api = new Hono<Env>();

  // The upload page: the moment, this person's own photographs on it, and how many more they may add.
  api.get('/guest-photos/:ref/:event', async (c) => {
    const { deck, event } = await target(c, c.req.param('event'));
    const me = c.get('user');
    const counts = guestPhotoCounts(db, deck.id, me.id);
    const page: GuestPhotoPage = {
      deck: { name: deck.name, ref: c.req.param('ref') },
      moment: { id: event.id, headline: event.headline },
      photos: myGuestPhotos(db, event.id, me.id),
      left: Math.max(0, MAX_PHOTOS_PER_DECK - counts.total),
      limit: MAX_PHOTOS_PER_DECK,
    };
    return c.json(page);
  });

  api.post('/guest-photos/:ref/:event', async (c) => {
    const { deck, event } = await target(c, c.req.param('event'));
    const me = c.get('user');
    const counts = guestPhotoCounts(db, deck.id, me.id);
    if (counts.total >= MAX_PHOTOS_PER_DECK) {
      return c.json(
        { error: `You’ve added ${String(MAX_PHOTOS_PER_DECK)} photos to this deck`, code: 'full' },
        409,
      );
    }
    if (counts.pending >= MAX_PHOTOS_WAITING) {
      return c.json(
        { error: 'Wait until the owner has looked at your other photos', code: 'waiting' },
        429,
      );
    }
    if (!c.req.header('content-type')?.toLowerCase().startsWith('multipart/form-data')) {
      throw new HTTPException(415, { message: 'Send the photo as multipart/form-data' });
    }
    const form = await c.req.parseBody();
    const file = form.file;
    if (!(file instanceof File)) throw new HTTPException(400, { message: 'Choose a photo' });
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new HTTPException(413, { message: 'The photo is larger than 20 MB' });
    }
    const caption = typeof form.caption === 'string' ? form.caption.trim() : '';
    if (caption.length > GUEST_PHOTO_CAPTION_MAX) {
      throw new HTTPException(400, {
        message: `Use at most ${String(GUEST_PHOTO_CAPTION_MAX)} characters`,
      });
    }
    // Counted once the request is sound, so a refused file doesn't use up someone's turns.
    if (!uploads(me.id, now())) {
      c.header('Retry-After', '600');
      return c.json({ error: 'Too many photos at once. Wait a little.' }, 429);
    }
    // The deck's maker keeps the files, so they count against the maker's quota (M38).
    const maker = getUser(db, listMembers(db, deck.id).find((m) => m.maker)?.id ?? '');
    if (!maker) throw notFound();
    const noRoom = () =>
      new HTTPException(403, {
        res: Response.json(
          { error: 'This deck has no room for more photos', code: 'quota' },
          { status: 403 },
        ),
      });
    const check = async (adding: Parameters<QuotaGuard['check']>[1]) => {
      try {
        await quotas?.check(maker, adding);
      } catch (err) {
        if (err instanceof HTTPException && (err.status === 403 || err.status === 413)) {
          throw noRoom();
        }
        throw err;
      }
    };
    await check({ photo: true });
    const stored = await save(uploadFolder(maker.id), await file.bytes(), (bytes) =>
      check({ bytes, file: 'photo' }),
    );
    let post: ReturnType<typeof addGuestPost>;
    try {
      post = addGuestPost(db, {
        kind: 'photo',
        deckId: deck.id,
        eventId: event.id,
        userId: me.id,
        text: caption,
        photo: stored,
        status: 'pending',
        at: new Date(now()),
      });
    } catch (error) {
      // Nothing would ever point at the files again: take them back at once (M46).
      await removeFiles(db, store, [stored.key]).catch(() => undefined);
      throw error;
    }
    return c.json(post, 201);
  });

  // Its uploader takes a photograph back while it waits; once approved, it is the owners'.
  api.delete('/guest-photos/:ref/photos/:id', async (c) => {
    const post = guestPostById(db, c.req.param('id'));
    const me = c.get('user');
    if (!post || post.kind !== 'photo' || post.author.id !== me.id) throw notFound();
    if (post.status === 'approved') {
      return c.json({ error: 'The owner has added this photo to the deck', code: 'approved' }, 409);
    }
    if (!deleteGuestPost(db, post.id, { userId: me.id })) throw notFound();
    if (post.photo) await removeFiles(db, store, [post.photo.key]);
    return c.body(null, 204);
  });

  return api;
}

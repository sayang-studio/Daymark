// The guest book (M32): people signed in to this Daymark react to a deck's moments and leave
// short greetings, while the instance and the deck both allow it; owners and editors approve each
// greeting before it shows (unless the deck shows them at once). The deck page reads it as JSON,
// so its own HTML, the offline copy and link previews never carry a greeting. A covered moment
// (M25) has no guest book until its reveal; a hidden one takes its guest book with it.
import {
  GreetingCreateSchema,
  GuestPostDecisionSchema,
  ReactionSchema,
  guestBookOpen,
  isPast,
  presentDeck,
  type Deck,
  type PublicGuestBook,
} from '@daymark/core';
import {
  addGuestImage,
  addGuestPost,
  clearReaction,
  decideGuestPost,
  deckById,
  deckGuestBook,
  deleteGuestPost,
  getSettings,
  guestPostById,
  guestPostCounts,
  publicGuestBook,
  removeGuestImage,
  setReaction,
  type Db,
  type User,
} from '@daymark/db';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';

import { removeFiles } from './media';
import { requireRole } from './members';
import type { ObjectStore } from '@daymark/storage';

type Env = { Variables: { user: User } };
type Body = <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;

/** Greetings one person may leave in ten minutes, and reactions in a minute. */
export const GREETINGS_PER_10_MIN = 10;
export const REACTIONS_PER_MINUTE = 60;
/** Greetings one person may have waiting on a deck, and the most one moment holds. */
export const MAX_WAITING = 10;
export const MAX_ON_MOMENT = 500;

/** Who may see a deck right now: null when it is missing, closed to them or behind its gate. */
export type GuestAccess = (c: Context) => Promise<{ deck: Deck; isMember: boolean } | null>;

const notFound = () => new HTTPException(404, { message: 'Not found' });

/** A fixed window per person and kind of action, kept in memory like the MCP endpoint's. */
export function limiter(limit: number, windowMs: number) {
  const windows = new Map<string, { start: number; count: number }>();
  return (key: string, now: number): boolean => {
    const w = windows.get(key);
    if (!w || now - w.start >= windowMs) {
      // Keep the map small by forgetting finished windows, never live ones: clearing them all
      // would let a spray of new addresses reset everyone's count (M42).
      if (windows.size > 10_000) {
        for (const [k, v] of windows) if (now - v.start >= windowMs) windows.delete(k);
        // A bound on memory all the same.
        if (windows.size > 100_000) windows.clear();
      }
      windows.set(key, { start: now, count: 1 });
      return true;
    }
    w.count += 1;
    return w.count <= limit;
  };
}

/** The moments of a deck that have a guest book now: shown to visitors and not covered. */
export function openMoments(db: Db, deck: Deck, t: number): string[] {
  return presentDeck(deck, getSettings(db), t)
    .events.filter((e) => !e.covered)
    .map((e) => e.id);
}

export function guestBookApi({
  db,
  now,
  body,
  access,
  viewer,
  store = null,
}: {
  db: Db;
  /** Where guests' photographs (M33) are kept, so deleting one deletes its files. */
  store?: ObjectStore | null;
  now: () => number;
  body: Body;
  access: GuestAccess;
  /** The person signed in on this request, if any. */
  viewer: (c: Context) => Promise<User | null>;
}) {
  const greetings = limiter(GREETINGS_PER_10_MIN, 10 * 60_000);
  const reacts = limiter(REACTIONS_PER_MINUTE, 60_000);

  /** The deck and the moment a write is about, or the answer that refuses it. */
  const target = async (c: Context, eventId: string) => {
    const seen = await access(c);
    if (!seen || !guestBookOpen(seen.deck, getSettings(db))) throw notFound();
    if (!openMoments(db, seen.deck, now()).includes(eventId)) throw notFound();
    return seen;
  };

  // What the deck page shows: `/d/<ref>/guestbook.json`.
  const page = new Hono();
  page.get('/:ref/guestbook.json', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    const seen = await access(c);
    const settings = getSettings(db);
    if (!seen || !guestBookOpen(seen.deck, settings)) return c.json({ error: 'Not found' }, 404);
    const me = await viewer(c);
    const ref = c.req.param('ref');
    const answer: PublicGuestBook = {
      signedIn: !!me,
      signIn: `/app/guestbook/${encodeURIComponent(ref)}`,
      autoApprove: !!seen.deck.guestBook?.autoApprove,
      canReport: !!me && !seen.isMember,
      reportBase: `/app/report/${encodeURIComponent(ref)}?greeting=`,
      moments: publicGuestBook(db, seen.deck.id, openMoments(db, seen.deck, now()), me?.id ?? null),
    };
    return c.json(answer);
  });

  // What people signed in do: `/api/guestbook/<ref>/…`, a session only (tokens.ts).
  const api = new Hono<Env>();
  api.post('/guestbook/:ref/:event/greetings', async (c) => {
    const { text } = await body(c, GreetingCreateSchema);
    const eventId = c.req.param('event');
    const { deck } = await target(c, eventId);
    const me = c.get('user');
    const t = now();
    const counts = guestPostCounts(db, deck.id, eventId, me.id);
    const auto = !!deck.guestBook?.autoApprove;
    if (!auto && counts.pendingMine >= MAX_WAITING) {
      return c.json(
        { error: 'Wait until the owner has read your other greetings', code: 'waiting' },
        429,
      );
    }
    if (counts.onMoment >= MAX_ON_MOMENT) {
      return c.json({ error: 'This moment’s guest book is full', code: 'full' }, 409);
    }
    if (!greetings(me.id, t)) {
      c.header('Retry-After', '600');
      return c.json({ error: 'Too many greetings. Wait a little.' }, 429);
    }
    const post = addGuestPost(db, {
      kind: 'greeting',
      deckId: deck.id,
      eventId,
      userId: me.id,
      text,
      status: auto ? 'approved' : 'pending',
      at: new Date(t),
    });
    return c.json(post, 201);
  });

  // A writer deletes their own greeting at any time, whatever became of it.
  api.delete('/guestbook/:ref/greetings/:id', (c) => {
    if (!deleteGuestPost(db, c.req.param('id'), { userId: c.get('user').id })) throw notFound();
    return c.body(null, 204);
  });

  api.put('/guestbook/:ref/:event/reaction', async (c) => {
    const { reaction } = await body(c, ReactionSchema);
    const eventId = c.req.param('event');
    const { deck } = await target(c, eventId);
    const me = c.get('user');
    const t = now();
    if (!reacts(me.id, t)) {
      c.header('Retry-After', '60');
      return c.json({ error: 'Too many reactions. Wait a little.' }, 429);
    }
    setReaction(db, { deckId: deck.id, eventId, userId: me.id, reaction, at: new Date(t) });
    return c.body(null, 204);
  });
  // One's own reaction is taken back whatever became of the guest book, the moment or the deck; the
  // answer is the same when there was none, so it says nothing about a moment one can't see.
  api.delete('/guestbook/:ref/:event/reaction', (c) => {
    clearReaction(db, c.req.param('event'), c.get('user').id);
    return c.body(null, 204);
  });

  // The editor's queue: every post on a deck for its owners and editors, whatever the switches,
  // so turning the guest book off never hides what is waiting from them.
  api.get('/decks/:deck/guestbook', (c) => {
    requireRole(db, c, 'editor');
    return c.json(deckGuestBook(db, c.req.param('deck')));
  });
  api.patch('/decks/:deck/guestbook/:id', async (c) => {
    const { status } = await body(c, GuestPostDecisionSchema);
    requireRole(db, c, 'editor');
    const deckId = c.req.param('deck');
    const found = guestPostById(db, c.req.param('id'));
    if (!found || found.deckId !== deckId) throw notFound();
    // A guest's photograph (M33) joins the moment when approved: its photographs, or its memory's
    // album once the day is over. It is rejected by deleting it, never hidden.
    if (found.kind === 'photo') {
      if (status === 'hidden') {
        throw new HTTPException(400, { message: 'Delete a photo instead of hiding it' });
      }
      if (found.status === 'approved') return c.json(found);
      const event = deckById(db, deckId)?.events.find((e) => e.id === found.eventId);
      if (!event || !found.photo) throw notFound();
      const album = isPast(event, now());
      const added = addGuestImage(db, deckId, event.id, found.photo.key, found.text || null, album);
      if (added === 'full') {
        return c.json(
          {
            error: album
              ? 'The memory’s album is full: remove a photo from it first'
              : 'This moment has as many photographs as it can show: remove one first',
            code: 'full',
          },
          409,
        );
      }
      if (!added) throw notFound();
    }
    const post = decideGuestPost(
      db,
      c.req.param('deck'),
      c.req.param('id'),
      status,
      c.get('user').id,
      new Date(now()),
    );
    if (!post) throw notFound();
    return c.json(post);
  });
  api.delete('/decks/:deck/guestbook/:id', async (c) => {
    requireRole(db, c, 'editor');
    const deckId = c.req.param('deck');
    const found = guestPostById(db, c.req.param('id'));
    if (!found || found.deckId !== deckId) throw notFound();
    if (!deleteGuestPost(db, found.id, { deckId })) throw notFound();
    // A photograph (M33) leaves the moment it joined, and its files go.
    if (found.photo) {
      removeGuestImage(db, deckId, found.photo.key);
      await removeFiles(db, store, [found.photo.key]);
    }
    return c.body(null, 204);
  });

  return { page, api };
}

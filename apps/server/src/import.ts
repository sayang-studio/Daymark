// Import (M39): read a calendar file, a birthday list or contacts into moments to choose from, then
// add the ones the owner ticked. Nothing is kept between the two steps: the file is read, answered
// as a preview and dropped. A calendar link is read once, through the same guarded fetcher as
// webhooks, and never on behalf of anything but a person signed in (tokens can't reach this).

import {
  ImportError,
  ImportReadSchema,
  ImportSaveSchema,
  MAX_IMPORT_TEXT,
  markDuplicates,
  readImport,
  type Deck,
} from '@daymark/core';
import { createDeck, createEvents, getDeck, roleAllows, type Db, type User } from '@daymark/db';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';

import { LocalAddressError, localHostName, type Fetcher } from './webhooks';

type Env = { Variables: { user: User } };

const LINK_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

const refuse = (message: string, status: 400 | 403 | 404 = 400): never => {
  const res = Response.json({ error: message, code: 'import' }, { status });
  throw new HTTPException(status, { res });
};

/** A calendar link as typed, or why it can't be read: web addresses on the internet only. */
function linkProblem(raw: string): { url: URL } | { problem: string } {
  let url: URL;
  try {
    // Calendar apps hand out `webcal://` links; they are plain https.
    url = new URL(raw.replace(/^webcals?:\/\//i, 'https://'));
  } catch {
    return { problem: 'That isn’t a link' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { problem: 'Use a link that starts with https://, http:// or webcal://' };
  }
  if (url.username || url.password) return { problem: 'Leave the user name and password out' };
  if (localHostName(url.hostname)) {
    return { problem: 'Daymark only reads calendars on the internet, not on a local network' };
  }
  return { url };
}

/**
 * Reads a calendar link once: no address on a local network (checked again on every redirect and,
 * on Node, on the address it connects to), at most three redirects, ten seconds in all, and no
 * more than the import's text limit.
 */
export async function readCalendarLink(
  fetcher: Fetcher,
  raw: string,
  timeoutMs = LINK_TIMEOUT_MS,
): Promise<string> {
  const signal = AbortSignal.timeout(timeoutMs);
  let next = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const checked = linkProblem(next);
    if ('problem' in checked) return refuse(checked.problem);
    let res: Response;
    try {
      res = await fetcher(
        new Request(checked.url, {
          redirect: 'manual',
          signal,
          headers: { accept: 'text/calendar, text/plain;q=0.5, */*;q=0.1' },
        }),
        { publicOnly: true },
      );
    } catch (error) {
      if (error instanceof LocalAddressError) {
        return refuse('Daymark only reads calendars on the internet, not on a local network');
      }
      return refuse(
        signal.aborted ? 'That link took too long to answer' : 'That link couldn’t be reached',
      );
    }
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      try {
        next = new URL(location, checked.url).href;
      } catch {
        return refuse('That link sends Daymark somewhere it can’t go');
      }
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      return refuse(`That link answered ${String(res.status)}, not a calendar`);
    }
    return readCapped(res, signal);
  }
  return refuse('That link sends Daymark on too many times');
}

/** The body as text, refused once it passes the import's limit or the time runs out. */
async function readCapped(res: Response, signal: AbortSignal): Promise<string> {
  const tooLarge = 'That calendar is too large to import; 2 MB is the most';
  if (Number(res.headers.get('content-length') ?? 0) > MAX_IMPORT_TEXT) {
    await res.body?.cancel();
    return refuse(tooLarge);
  }
  const reader = res.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_IMPORT_TEXT) {
        await reader.cancel();
        return refuse(tooLarge);
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    return refuse(
      signal.aborted ? 'That link took too long to answer' : 'That link stopped answering',
    );
  }
  return text + decoder.decode();
}

/** A deck the signed-in person may add moments to: 404 for non-members, 403 for viewers. */
function editableDeck(db: Db, user: User, deckId: string): Deck {
  const deck = getDeck(db, user.id, deckId);
  if (!deck) return refuse('Not found', 404);
  if (!roleAllows(deck.membership.role, 'editor')) {
    return refuse('Only the deck’s owners and editors can add moments', 403);
  }
  return deck;
}

export function importApi({
  db,
  body,
  fetcher,
  now,
  checkNewDeck,
}: {
  db: Db;
  body: <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;
  fetcher: Fetcher;
  now: () => number;
  /** Refuses a new deck over the person's quota (M38). */
  checkNewDeck: (user: User) => Promise<void>;
}) {
  const api = new Hono<Env>();

  // Reads a file or link into a preview. Nothing is saved, and the text isn't kept.
  api.post('/import/read', async (c) => {
    const input = await body(c, ImportReadSchema);
    const user = c.get('user');
    const deck = input.deck === undefined ? null : editableDeck(db, user, input.deck);
    const { source } = input;
    const text = source.kind === 'link' ? await readCalendarLink(fetcher, source.url) : source.text;
    // A link is always a calendar; what it holds is checked by the reader.
    const kind = source.kind === 'link' ? 'ics' : source.kind;
    try {
      const preview = readImport(kind, text, {
        timeZone: input.timeZone,
        now: now(),
        ...(input.dayFirst === undefined ? {} : { dayFirst: input.dayFirst }),
      });
      const candidates = deck
        ? markDuplicates(preview.candidates, deck.events)
        : preview.candidates;
      return c.json({ ...preview, candidates });
    } catch (error) {
      if (error instanceof ImportError) return refuse(error.message);
      throw error;
    }
  });

  // Adds the ticked moments to a deck, or makes a new deck of them: all of them or none.
  api.post('/import', async (c) => {
    const input = await body(c, ImportSaveSchema);
    const user = c.get('user');
    if (input.deck !== undefined) {
      editableDeck(db, user, input.deck);
      const added = createEvents(db, user.id, input.deck, input.events);
      if (!added) return refuse('Not found', 404);
      return c.json({ deck: input.deck, added: added.length }, 201);
    }
    await checkNewDeck(user);
    const deck = createDeck(db, user.id, { name: input.name ?? '', events: input.events });
    return c.json({ deck: deck.id, added: deck.events.length }, 201);
  });

  return api;
}

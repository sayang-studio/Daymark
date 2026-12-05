// The versioned, read-only API (M29): what is next and how long until it, as JSON for scripts and
// Home Assistant, as plain text and as a PNG sized for e-ink frames. A deck shared by link
// answers anyone; any other deck only its owner (a session or a token). Without `deck`, the
// owner's next moment across all their decks.

import {
  countdown,
  daysUntil,
  deckPath,
  longDate,
  momentPath,
  nextMoment,
  opensToVisitors,
  revealedOn,
  whenWords,
  type Deck,
  type MomentTime,
} from '@daymark/core';
import { deckRole, findDeckByRef, listDecks, type Db, type User } from '@daymark/db';
import { EINK_DEFAULT, EINK_MAX, EINK_MIN, einkPng, type FaceLoader } from '@daymark/storage';
import { Hono, type Context } from 'hono';

/** Who is asking: a person, nobody, or a token that doesn't work (answered 401). */
export type Asker = { user: User | null } | 'invalid-token';

/** The answer of `/api/v1/next`. Times are ISO 8601 in UTC; `localDateTime` is the moment's own. */
export type NextAnswer = {
  now: string;
  deck: DeckRef | null;
  next: NextMomentAnswer | null;
};
type DeckRef = { id: string; name: string; url: string };
type NextMomentAnswer = {
  id: string;
  deck: DeckRef;
  headline: string;
  eyebrow: string;
  at: string;
  localDateTime: string;
  timeZone: string;
  url: string;
  /** Calendar days until its day, in its zone: 0 on the day. */
  days: number;
  /** Seconds until it, and the same split as the countdown shows it. */
  seconds: number;
  countdown: { days: number; hours: number; minutes: number; seconds: number };
  /** `In 42 days`, `Tomorrow` or `Today`. */
  words: string;
  /**
   * Still covered (M25): the headline is a placeholder, the eyebrow empty and the time the
   * reveal's, as visitors see it.
   */
  covered: boolean;
};

const deckRef = (deck: Deck, baseUrl: URL): DeckRef => ({
  id: deck.id,
  name: deck.name,
  url: new URL(deckPath(deck.slug ?? deck.id), baseUrl).href,
});

export function nextAnswer(
  decks: readonly Deck[],
  one: Deck | null,
  baseUrl: URL,
  now: number,
): NextAnswer {
  let best: { deck: Deck; time: MomentTime } | null = null;
  for (const deck of decks) {
    const time = nextMoment(deck, now);
    if (time && (!best || time.instant < best.time.instant)) best = { deck, time };
  }
  const next = best && {
    id: best.time.id,
    deck: deckRef(best.deck, baseUrl),
    headline: best.time.headline,
    eyebrow: best.time.eyebrow,
    at: new Date(best.time.instant).toISOString(),
    localDateTime: best.time.localDateTime,
    timeZone: best.time.timeZone,
    url: new URL(momentPath(best.deck.slug ?? best.deck.id, best.time.id), baseUrl).href,
    days: daysUntil(best.time.instant, best.time.timeZone, now),
    seconds: countdown(best.time.instant, now).totalSeconds,
    countdown: (({ days, hours, minutes, seconds }) => ({ days, hours, minutes, seconds }))(
      countdown(best.time.instant, now),
    ),
    words: whenWords(best.time.instant, best.time.timeZone, now),
    covered: best.time.covered,
  };
  return {
    now: new Date(now).toISOString(),
    deck: one ? deckRef(one, baseUrl) : null,
    next,
  };
}

/** What the text and the picture say: the deck, the moment, the number and its unit, the date. */
export function nextWords(answer: NextAnswer) {
  const n = answer.next;
  const label = answer.deck?.name ?? n?.deck.name ?? 'Daymark';
  if (!n) return { label, title: 'Nothing to count down to', big: '', unit: '', line: '' };
  const big = n.days >= 2 ? String(n.days) : n.words;
  return {
    label,
    title: n.headline,
    big,
    unit: n.days >= 2 ? 'days' : '',
    line: n.covered
      ? revealedOn(Date.parse(n.at), n.timeZone, Date.parse(answer.now))
      : longDate(Date.parse(n.at), n.timeZone),
  };
}

const size = (raw: string | undefined, fallback: number) => {
  const n = raw === undefined ? fallback : Number(raw);
  return Number.isInteger(n) && n >= EINK_MIN && n <= EINK_MAX ? n : null;
};

export function nextApi({
  db,
  baseUrl,
  now,
  asker,
  faces,
}: {
  db: Db;
  baseUrl: URL;
  now: () => number;
  asker: (c: Context) => Promise<Asker>;
  faces: FaceLoader | null;
}) {
  const api = new Hono();

  /** The answer for this request, or the response that refuses it. */
  const answer = async (
    c: Context,
  ): Promise<{ answer: NextAnswer; shared: boolean } | Response> => {
    const who = await asker(c);
    if (who === 'invalid-token') {
      c.header('WWW-Authenticate', 'Bearer error="invalid_token"');
      return c.json({ error: 'That token doesn’t work: it may have run out or been revoked' }, 401);
    }
    const t = now();
    const ref = c.req.query('deck');
    if (ref === undefined || ref === '') {
      if (!who.user) return c.json({ error: 'Name a deck, or sign in or send a token' }, 401);
      const mine = listDecks(db, who.user.id);
      return { answer: nextAnswer(mine, null, baseUrl, t), shared: false };
    }
    const found = findDeckByRef(db, ref);
    // Its members (M23) reach it whatever its access, a token acting as its person included.
    const isMember = !!found && !!who.user && deckRole(db, who.user.id, found.deck.id) !== null;
    const shared = !!found && opensToVisitors(found.deck) && found.deck.access === 'link';
    // Anyone else's private or password deck is answered exactly like a missing one.
    if (!found || (!isMember && !shared)) return c.json({ error: 'Not found' }, 404);
    return {
      answer: nextAnswer([found.deck], found.deck, baseUrl, t),
      shared: shared && !isMember,
    };
  };
  const cache = (c: Context, shared: boolean) =>
    c.header('Cache-Control', shared ? 'public, max-age=60' : 'private, no-store');

  api.get('/next', async (c) => {
    const got = await answer(c);
    if (got instanceof Response) return got;
    cache(c, got.shared);
    return c.json(got.answer);
  });

  api.get('/next.txt', async (c) => {
    const got = await answer(c);
    if (got instanceof Response) return got;
    cache(c, got.shared);
    const w = nextWords(got.answer);
    const lines = got.answer.next
      ? [w.title, got.answer.next.words, w.line, w.label]
      : [w.title, w.label];
    return c.text(`${lines.join('\n')}\n`);
  });

  api.get('/next.png', async (c) => {
    const width = size(c.req.query('width'), EINK_DEFAULT.width);
    const height = size(c.req.query('height'), EINK_DEFAULT.height);
    if (width === null || height === null) {
      return c.json(
        { error: `Use a width and height from ${String(EINK_MIN)} to ${String(EINK_MAX)}` },
        400,
      );
    }
    const got = await answer(c);
    if (got instanceof Response) return got;
    if (!faces) return c.json({ error: 'Pictures aren’t available on this server' }, 503);
    cache(c, got.shared);
    const png = await einkPng(faces, nextWords(got.answer), width, height);
    c.header('Content-Type', 'image/png');
    return c.body(png as Uint8Array<ArrayBuffer>);
  });

  return api;
}

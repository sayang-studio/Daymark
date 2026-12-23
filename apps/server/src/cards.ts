// Preview cards (M15): the picture a shared deck or moment shows in messages and on social media.
// What goes on a card, its version for `og:image` addresses, and a small cache of painted cards;
// the painting itself is sharp's on Node and the Images binding's on Workers (CardRenderer).
import {
  longDate,
  nextDayStart,
  themePreset,
  whenWords,
  type Deck,
  type PresentedDeck,
  type PresentedEvent,
} from '@daymark/core';
import { agoWords } from '@daymark/presentation';
import { variantKey, type CardRenderer, type CardSpec, type ObjectStore } from '@daymark/storage';

/** What a card shows, and the stored photograph it is painted on. */
export type CardInput = {
  spec: CardSpec;
  photoKey: string | null;
  zone: string | null;
  /** The covered moment on the card (M25), whose reveal outdates it. */
  covered?: PresentedEvent | null;
};

/**
 * The card of a deck (its opening moment) or of one of its moments. A password deck's card is
 * neutral, whoever asks: no photograph, no title, so a link pasted anywhere leaks nothing. Only
 * uploads and library pictures are painted; an external picture would make the server fetch any
 * address an owner typed, so those moments get their theme's gradient.
 */
export function cardInput(
  deck: Pick<Deck, 'access' | 'name'>,
  presented: PresentedDeck,
  event: PresentedEvent | null,
  now: number,
): CardInput {
  if (deck.access === 'password') return { spec: { kind: 'private' }, photoKey: null, zone: null };
  const theme = event?.theme ?? null;
  const glow = themePreset(theme?.preset ?? 'classic').glow;
  // A moment without a photograph of its own shows the deck's (M44), as the deck itself does.
  const photo = (event ? [...event.images, ...(presented.backdrop?.images ?? [])] : []).find(
    (image) => image.source.kind !== 'url',
  );
  const source = photo?.source;
  const fallback = themePreset('classic').tokens;
  const date = event ? longDate(event.instant, event.timeZone) : null;
  // A memory (M26) says how long ago its day was, as the deck does.
  const when = event?.memory
    ? agoWords(event.memory.days)
    : event && whenWords(event.instant, event.timeZone, now);
  return {
    spec: {
      kind: 'moment',
      label: event ? presented.name : 'Daymark',
      title: event ? event.headline : presented.name,
      when,
      // Once past, the words may be the date already.
      date: date === when ? null : date,
      theme: {
        ink: theme?.ink ?? fallback.ink,
        accent: theme?.accent ?? fallback.accent,
        text: theme?.text ?? fallback.text,
        label: theme?.label ?? fallback.label,
        display: theme?.display ?? fallback.display,
        body: theme?.body ?? fallback.body,
        headline: theme?.headline ?? fallback.headline,
        scrim: theme?.scrim ?? fallback.scrim,
        glow,
      },
      focus: photo && source && source.kind !== 'url' ? photo.focus : null,
    },
    photoKey: source && source.kind !== 'url' ? variantKey(source.key, 1280) : null,
    zone: event?.timeZone ?? null,
    covered: event?.covered ? event : null,
  };
}

/** Raise when the card's layout or fonts change, so cards painted before get new addresses. */
const CARD_DESIGN = 2;

/** A short, stable name for what a card shows: it changes when the card would look different. */
export async function cardVersion(input: CardInput): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([CARD_DESIGN, input.spec, input.photoKey]));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** `max` seconds, or fewer when a covered moment (M25) opens sooner: no cache keeps its cover. */
export function untilReveal(event: PresentedEvent | null, now: number, max: number): number {
  if (!event?.covered) return max;
  return Math.max(1, Math.min(max, Math.ceil((event.instant - now) / 1000)));
}

/**
 * How long a cache may keep a card: until its days-left words change or its moment is revealed,
 * and at most an hour.
 */
export function cardMaxAge(input: CardInput, now: number): number {
  if (!input.zone) return 3600;
  const day = Math.floor((nextDayStart(input.zone, now) - now) / 1000);
  return untilReveal(input.covered ?? null, now, Math.max(60, Math.min(3600, day)));
}

/**
 * Paints cards and keeps the latest few by version, so a link shared in a busy chat is painted
 * once. A version names everything on the card, so a kept card is never stale.
 */
export function cardPainter(render: CardRenderer, store: ObjectStore | null, keep = 48) {
  const painted = new Map<string, Promise<Uint8Array>>();
  return async (input: CardInput): Promise<{ version: string; body: Uint8Array }> => {
    const version = await cardVersion(input);
    let card = painted.get(version);
    if (card) {
      // Most recently used goes last.
      painted.delete(version);
    } else {
      card = (async () => {
        const photo = input.photoKey && store ? await store.get(input.photoKey) : null;
        return render(input.spec, photo?.body ?? null);
      })();
      card.catch(() => painted.delete(version));
    }
    painted.set(version, card);
    while (painted.size > keep) {
      const oldest = painted.keys().next().value;
      if (oldest === undefined) break;
      painted.delete(oldest);
    }
    return { version, body: await card };
  };
}

// Reveals (M25): a moment that stays covered until a chosen local time in a zone. Until then
// visitors get only a cover and a countdown to the reveal, never the moment's words or pictures.
// No zod here, so the browser bundle may import it.
import type { MemberDeck } from './api';
import type { Deck, DeckEvent } from './schema';
import { zonedToInstant, type LocalDateTime } from './time';

export type Reveal = { localDateTime: LocalDateTime; timeZone: string };

/** What a covered moment is called wherever a title is needed: link previews, the API, feeds. */
export const COVERED_HEADLINE = 'A surprise';

/** The instant a moment is revealed at, or null for one that is never covered. */
export function revealInstant(event: { reveal?: Reveal | undefined }): number | null {
  return event.reveal ? zonedToInstant(event.reveal.localDateTime, event.reveal.timeZone) : null;
}

/** Whether a moment is still covered at `now`; it opens at its reveal instant exactly. */
export function isCovered(event: { reveal?: Reveal | undefined }, now: number): boolean {
  const at = revealInstant(event);
  return at !== null && now < at;
}

/** `Revealed on 18 December`, with the year when it isn't the current one in that zone. */
export function revealedOn(instant: number, timeZone: string, now: number): string {
  const year = (t: number) =>
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric' }).format(t);
  const date = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'long',
    ...(year(instant) === year(now) ? {} : { year: 'numeric' }),
  }).format(instant);
  return `Revealed on ${date}`;
}

/**
 * A deck as a viewer-role member gets it (M23): moments still covered at `now` keep only their
 * id, reveal, visibility and look, under the placeholder headline, so a surprise stays one for
 * the people it is shared with. Owners and editors get the deck whole.
 */
export function coverDeck<D extends Pick<Deck, 'events'>>(deck: D, now: number): D {
  return {
    ...deck,
    events: deck.events.map((event): DeckEvent => {
      if (!event.reveal || !isCovered(event, now)) return event;
      return {
        id: event.id,
        localDateTime: event.reveal.localDateTime,
        timeZone: event.reveal.timeZone,
        reveal: event.reveal,
        headline: COVERED_HEADLINE,
        visible: event.visible,
        images: [],
        ...(event.theme ? { theme: event.theme } : {}),
        ...(event.version === undefined ? {} : { version: event.version }),
      };
    }),
  };
}

/** A deck as one of its members gets it from the API: covered moments covered for a viewer. */
export function deckForMember<D extends MemberDeck>(deck: D, now: number): D {
  return deck.membership.role === 'viewer' ? coverDeck(deck, now) : deck;
}

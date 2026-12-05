// What the share dialog shares: the whole deck or one of its moments (M15), as a link, a QR code
// and a link preview card. The paths come from @daymark/core, as the server's routes do.
import { cardPath, deckPath, momentPath, type Deck } from '@daymark/core';

/** The whole deck (`moment` null), or one moment, opened in its deck or shown `alone`. */
export type ShareTarget = { moment: string | null; alone: boolean };

export const WHOLE_DECK: ShareTarget = { moment: null, alone: false };

/** A deck's short link, or its id. */
const ref = (deck: Pick<Deck, 'id' | 'slug'>) => deck.slug ?? deck.id;

/** The public address of what is shared, on the configured origin. */
export function shareUrl(
  origin: string,
  deck: Pick<Deck, 'id' | 'slug'>,
  target: ShareTarget = WHOLE_DECK,
): string {
  return `${origin}${
    target.moment ? momentPath(ref(deck), target.moment, target.alone) : deckPath(ref(deck))
  }`;
}

/** The link preview card of what is shared. */
export function shareCardUrl(
  origin: string,
  deck: Pick<Deck, 'id' | 'slug'>,
  target: ShareTarget = WHOLE_DECK,
): string {
  return `${origin}${cardPath(ref(deck), target.moment)}`;
}

/** The moments a visitor can open, in the deck's own order. */
export function shareableMoments(deck: Pick<Deck, 'events'>) {
  return deck.events.filter((e) => e.visible);
}

const slugify = (s: string) =>
  s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** A file name for the QR code: the deck's, then the moment's headline. */
export function qrFileName(deck: Pick<Deck, 'slug' | 'name' | 'events'>, target: ShareTarget) {
  const base = slugify(deck.slug ?? deck.name) || 'deck';
  const moment = target.moment && deck.events.find((e) => e.id === target.moment);
  const extra = moment ? slugify(moment.headline).slice(0, 40).replace(/-$/, '') : '';
  return extra ? `${base}-${extra}` : base;
}

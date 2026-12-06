// What the share dialog shares: the whole deck or one of its moments (M15), as a link, a QR code
// and a link preview card, or a moment as a countdown for other websites (M14). The paths come
// from @daymark/core, as the server's routes do.
import {
  EMBED_SIZES,
  afterDayShow,
  cardPath,
  deckPath,
  embedPath,
  kioskPath,
  momentPath,
  type Deck,
  type EmbedOptions,
} from '@daymark/core';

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

/** The deck for a TV or a tablet on the wall (M36). */
export function kioskUrl(origin: string, deck: Pick<Deck, 'id' | 'slug'>): string {
  return `${origin}${kioskPath(ref(deck))}`;
}

/** How each choice of a kiosk's pace reads (M36). */
export function kioskIntervalName(seconds: number): string {
  if (seconds < 60) return `${String(seconds)} seconds`;
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? '1 minute' : `${String(minutes)} minutes`;
}

/** The link preview card of what is shared. */
export function shareCardUrl(
  origin: string,
  deck: Pick<Deck, 'id' | 'slug'>,
  target: ShareTarget = WHOLE_DECK,
): string {
  return `${origin}${cardPath(ref(deck), target.moment)}`;
}

/**
 * The moments a visitor can open at `now`, in the deck's own order: not hidden, and not past their
 * day in a deck that hides those (M26), whose links answer 404.
 */
export function shareableMoments(deck: Pick<Deck, 'events' | 'afterDay'>, now: number) {
  return deck.events.filter(
    (e) => e.visible && afterDayShow(e, deck.afterDay ?? 'keep', now) !== 'hidden',
  );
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

/** How an embed goes on another site: an iframe, or a placeholder that `/embed.js` fills. */
export type EmbedCode = 'iframe' | 'script';

/** The embedded countdown's own address. */
export function embedUrl(
  origin: string,
  deck: Pick<Deck, 'id' | 'slug'>,
  moment: string,
  options: EmbedOptions,
): string {
  return `${origin}${embedPath(ref(deck), moment, options)}`;
}

const attr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The code an owner pastes into another website to show one moment's countdown. */
export function embedSnippet(
  origin: string,
  deck: Pick<Deck, 'id' | 'slug'>,
  moment: { id: string; headline: string },
  options: EmbedOptions,
  code: EmbedCode,
): string {
  const title = attr(`Countdown to ${moment.headline}`);
  if (code === 'script') {
    return `<div data-daymark="${attr(`${ref(deck)}/${moment.id}`)}" data-size="${options.size}" data-style="${options.style}" data-title="${title}"></div>
<script src="${attr(origin)}/embed.js" async></script>`;
  }
  const { width, height } = EMBED_SIZES[options.size];
  return `<iframe src="${attr(embedUrl(origin, deck, moment.id, options))}" title="${title}" width="${String(width)}" height="${String(height)}" style="border:0;border-radius:16px;max-width:100%" loading="lazy"></iframe>`;
}

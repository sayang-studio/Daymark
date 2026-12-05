// The gallery of discoverable decks at `/explore` (M30), from the design canvas (docs/design.md,
// Management → Discoverable decks), and the structured data a discoverable deck's page carries.
// Built only from `galleryEntry`, so a covered moment (M25) never reaches either. Script-free
// like the rest of the public site.

import { momentPath, whenWords, zonedIso, type GalleryEntry } from '@daymark/core';
import { esc } from '@daymark/presentation';

import { imageSrcset, imageUrl, type PageAssets } from './pages';
import { EXPLORE_PATH } from './seo';
import { fontPreloads, jsonLd, siteFooter, siteHead, siteHeader } from './site';

/** A discoverable deck as the gallery lists it: its entry and where it lives. */
export type GalleryDeck = { entry: GalleryEntry; path: string };

export type ExploreOptions = {
  decks: readonly GalleryDeck[];
  now: number;
  canJoin: boolean;
  baseUrl: URL;
  assets: PageAssets;
};

const EXPLORE_CSS = `
.intro{display:flex;flex-direction:column;gap:18px;max-width:760px;padding-top:40px;padding-bottom:48px}
.gallery{margin-top:0;margin-bottom:0;padding-top:0;padding-bottom:32px;list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(260px,100%),1fr));gap:24px}
.deck{position:relative;display:flex;flex-direction:column;justify-content:flex-end;aspect-ratio:4/5;border-radius:18px;overflow:hidden;background:var(--ink);color:var(--cream);text-decoration:none}
.deck:hover,.deck:focus-visible{color:var(--cream)}
.deck img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:var(--fx,50%) var(--fy,50%);transition:transform .6s ease}
.deck:hover img{transform:scale(1.04)}
.deck::before{content:'';position:absolute;inset:0;z-index:1;background:linear-gradient(180deg,rgba(46,31,36,.35),rgba(46,31,36,.05) 30%,rgba(46,31,36,.35) 58%,rgba(46,31,36,.9))}
.deck span{position:relative;z-index:2}
.deck-text{display:flex;flex-direction:column;gap:10px;padding:22px}
.deck-when{font-size:11px;letter-spacing:.3em;text-transform:uppercase;color:var(--blush)}
.deck-name{font:500 30px/1.05 var(--serif)}
.deck-next{font-size:14px;line-height:1.45;opacity:.92}
.empty{padding:56px 0 96px;display:flex;flex-direction:column;gap:12px}
.empty h2{font-size:40px}
.note{margin:0;padding-bottom:64px;font-size:14px;line-height:1.6;color:var(--soft);max-width:640px}
.deck:focus-visible{outline:3px solid var(--rose);outline-offset:3px}
@media (prefers-reduced-motion:reduce){.deck img{transition:none}.deck:hover img{transform:none}}`;

function tile({ entry, path }: GalleryDeck, now: number): string {
  const next = entry.next;
  const image = entry.image;
  const url = image ? imageUrl(image.source) : null;
  const srcset = image ? imageSrcset(image.source) : null;
  const picture =
    image && url
      ? `<img src="${esc(url)}"${srcset ? ` srcset="${esc(srcset)}" sizes="(max-width: 600px) 100vw, 320px"` : ''} alt="" loading="lazy" decoding="async" style="--fx:${String(image.focus.x * 100)}%;--fy:${String(image.focus.y * 100)}%">`
      : '';
  const when = next ? whenWords(next.instant, next.timeZone, now) : 'Nothing coming up';
  const nextLine = next ? `<span class="deck-next">Next: ${esc(next.headline)}</span>` : '';
  return `<li><a class="deck" href="${esc(path)}">${picture}<span class="deck-text"><span class="deck-when">${esc(when)}</span><span class="deck-name">${esc(entry.name)}</span>${nextLine}</span></a></li>`;
}

/** The gallery: every discoverable deck, soonest first, with no owner's name. */
export function explorePage({ decks, now, canJoin, baseUrl, assets }: ExploreOptions) {
  const list = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Countdowns anyone can look forward to',
    itemListElement: decks.map((deck, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      url: new URL(deck.path, baseUrl).href,
      name: deck.entry.name,
    })),
  };
  const body =
    decks.length > 0
      ? `<ul class="wrap gallery" role="list">${decks.map((d) => tile(d, now)).join('')}</ul>
<p class="wrap note">Every deck here was made public by its owner. Surprises stay covered until they are revealed.</p>`
      : `<section class="wrap empty"><h2>Nothing to explore yet.</h2><p class="lead">When someone here makes a deck discoverable, it shows up on this page.</p></section>`;
  return `${siteHead({
    path: EXPLORE_PATH,
    title: 'Explore countdowns · Daymark',
    description:
      'Festivals, seasons and evenings that their owners chose to share with everyone, soonest first.',
    baseUrl,
    indexed: true,
    assets,
    css: EXPLORE_CSS,
    head: `${fontPreloads(assets)}\n${jsonLd(list)}`,
  })}
<body>
${siteHeader(canJoin, { how: '/#how', selfHost: '/self-hosting', explore: true, current: 'explore' })}
<main>
<section class="wrap intro">
<h1><span class="eyebrow">Explore</span> Countdowns <em>anyone</em> can look forward to</h1>
<p class="lead">Festivals, seasons and evenings that their owners chose to share with everyone. Soonest first.</p>
</section>
${body}
</main>
${siteFooter()}
</body>
</html>`;
}

/**
 * Structured data for a discoverable deck's page: an `Event` for each moment still to come that
 * isn't covered, with its own address and preview card. `card` gives a moment's card path.
 */
export function deckEventsLd(
  entry: GalleryEntry,
  ref: string,
  baseUrl: URL,
  card: (eventId: string) => string | null,
): string {
  const events = entry.upcoming.map((moment) => {
    const image = card(moment.id);
    return {
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: moment.headline,
      startDate: zonedIso(moment.instant, moment.timeZone),
      eventStatus: 'https://schema.org/EventScheduled',
      url: new URL(momentPath(ref, moment.id), baseUrl).href,
      ...(moment.eyebrow ? { description: moment.eyebrow } : {}),
      ...(image ? { image: [new URL(image, baseUrl).href] } : {}),
      superEvent: { '@type': 'EventSeries', name: entry.name },
    };
  });
  return events.length > 0 ? jsonLd(events) : '';
}

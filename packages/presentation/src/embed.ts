// One moment as a small card for other websites (M14): its photograph, headline and live
// countdown in the moment's own layout and theme, with a link back to the deck. Rendered on the
// server into a page made for an iframe; `mountEmbed` in browser.ts keeps the countdown running.
import type { EmbedOptions, PresentedEvent, PresentedImage } from '@daymark/core';
import { revealedOn } from '@daymark/core/reveal';
import { countdown } from '@daymark/core/time';

import { agoWords, arrivedAgo, formatDate, formatWhen } from './format';
import {
  counterHtml,
  dayData,
  dayHtml,
  esc,
  momentState,
  repeatData,
  themeStyle,
  words,
  type RenderOptions,
  PROVIDERS,
} from './render';

export type EmbedRenderOptions = EmbedOptions & {
  now: number;
  imageUrl: RenderOptions['imageUrl'];
  imageSrcset?: RenderOptions['imageSrcset'];
  /** The deck's name, shown above the headline when the moment has no eyebrow. */
  deckName: string;
  /** Where the card links: the moment in its deck, opened in a new tab. */
  href: string;
  /** Where the small “Daymark” link points; left out when `null`. */
  creditHref: string | null;
  /** The deck's first photograph (M44), for a moment without one of its own. */
  fallbackImage?: PresentedImage | null;
};

const NEW_TAB = '<span class="dm-sr"> (opens in a new tab)</span>';

/**
 * The card's photograph and, for one from Unsplash or Pexels (M29), its credit as both ask: the
 * photographer and the provider, linked. A narrow banner has no room for it, so there the
 * photograph gives way to the gradient (styles below).
 */
function photo(
  event: PresentedEvent,
  options: EmbedRenderOptions,
): { html: string; credit: string } {
  const image = event.images[0] ?? options.fallbackImage ?? undefined;
  const url = image ? options.imageUrl(image.source) : null;
  if (!image || !url)
    return { html: '<div class="dm-embed-photo dm-embed-fallback"></div>', credit: '' };
  const srcset = options.imageSrcset?.(image.source) ?? null;
  const fx = `${String(Math.round(image.focus.x * 1000) / 10)}%`;
  const fy = `${String(Math.round(image.focus.y * 1000) / 10)}%`;
  const provider = image.credit ? PROVIDERS[image.credit.provider] : null;
  const credit =
    image.credit && provider
      ? `<span class="dm-embed-photo-credit">Photo by <a href="${esc(image.credit.url)}" target="_blank" rel="noopener noreferrer">${esc(image.credit.name)}${NEW_TAB}</a> on <a href="${esc(provider.home)}" target="_blank" rel="noopener noreferrer">${provider.name}${NEW_TAB}</a></span>`
      : '';
  return {
    html: `<div class="dm-embed-photo dm-embed-fallback${credit ? ' dm-embed-credited' : ''}"><img src="${esc(url)}"${srcset ? ` srcset="${esc(srcset)}" sizes="100vw"` : ''} alt="${esc(image.alt)}" decoding="async" style="--fx:${fx};--fy:${fy}"></div>`,
    credit,
  };
}

/** The embed's card, ready for `mountEmbed`. */
export function renderEmbed(event: PresentedEvent, options: EmbedRenderOptions): string {
  const { now, size, style, href, creditHref, deckName } = options;
  const t = event.theme;
  // On its day (M34) the card shows “now” and “next”; a covered moment carries no programme.
  const shown = momentState(event, now);
  const state =
    shown === 'day' ? 'day' : countdown(event.instant, now).arrived ? 'arrived' : 'counting';
  // A covered moment (M25) shows when it opens; it carries nothing of its own to show.
  const eyebrow = event.covered
    ? esc(event.headline)
    : event.eyebrow
      ? words(event, 'eyebrow')
      : esc(deckName);
  const headline = event.covered
    ? esc(revealedOn(event.instant, event.timeZone, now))
    : words(event, 'headline');
  const picture = event.covered
    ? { html: '<div class="dm-embed-photo dm-embed-cover"></div>', credit: '' }
    : photo(event, options);
  // The photographer's credit takes the Daymark link's place: a provider asks for it, we don't.
  const credit =
    picture.credit ||
    (creditHref
      ? `<a class="dm-embed-credit" href="${esc(creditHref)}" target="_blank" rel="noopener">Daymark${NEW_TAB}</a>`
      : '');
  // The theme sits on a wrapper, so the light style can set its own colours over it.
  return `<div class="dm-embed-theme" style="${themeStyle(t)}"><article class="dm-embed dm-embed-${size} dm-embed-${style} dm-cd-${t.countdown}${t.kenBurns ? ' dm-embed-drift' : ''}" data-daymark-embed data-instant="${String(event.instant)}"${repeatData(event)}${dayData(event)} data-state="${state}"${event.covered ? ' data-covered data-label="the reveal"' : ''} aria-label="${esc(event.headline)}">
${picture.html}
<div class="dm-embed-scrim"></div>
<div class="dm-embed-body">
<div class="dm-embed-text">
<p class="dm-embed-eyebrow">${eyebrow}</p>
<h1 class="dm-headline">${headline}</h1>
</div>
<div class="dm-counting">
${counterHtml(event, now)}
<p class="dm-when"><time datetime="${new Date(event.instant).toISOString()}">${esc(formatWhen(event.instant, event.timeZone))}</time></p>
</div>
<div class="dm-arrival">
<p class="dm-arrived">${event.covered ? 'Opening…' : event.memory ? esc(agoWords(event.memory.days)) : words(event, 'arrivalText', 'It’s here')}</p>
${event.covered ? '' : `<p class="dm-since">${event.memory ? '' : `<span data-since>${esc(arrivedAgo(event.instant, now))}</span> · `}<span data-date>${esc(formatDate(event.instant, event.timeZone))}</span></p>`}
</div>
${dayHtml(event, now)}
<p class="dm-embed-foot"><a class="dm-embed-open" href="${esc(href)}" target="_blank" rel="noopener">Open the countdown${NEW_TAB}</a>${credit}</p>
</div>
</article></div>`;
}

/** What an embed shows when its moment isn't there for visitors: the same for every reason. */
export function renderEmbedMissing({ size, style }: EmbedOptions): string {
  return `<article class="dm-embed dm-embed-${size} dm-embed-${style} dm-embed-missing" aria-label="Countdown not available">
<div class="dm-embed-body"><p class="dm-embed-eyebrow">Daymark</p><p class="dm-embed-quiet">This countdown isn’t available.</p></div>
</article>`;
}

/**
 * The embed page's styles. Everything is sized from the frame (`cqmin`), so the same card reads
 * at 400 × 300 and at the width of a phone; colours and fonts come from the moment's theme.
 */
export const EMBED_CSS = `
html,body{margin:0;height:100%;background:transparent}
.dm-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
:root{--dm-accent:var(--dm-gold);--dm-accent-soft:var(--dm-gold-soft);--dm-text:var(--dm-cream);--dm-label:var(--dm-blush);--dm-scrim:.86;--dm-display:var(--dm-serif);--dm-body:var(--dm-sans);--dm-digits:var(--dm-serif);--dm-digits-weight:500;--dm-flourish:italic}
.dm-embed-theme{height:100%}
.dm-embed{position:relative;box-sizing:border-box;height:100vh;overflow:hidden;container-type:size;border-radius:16px;
  background:rgb(var(--dm-ink));color:var(--dm-text);font-family:var(--dm-body);font-size:clamp(11px,4.4cqmin,20px);-webkit-font-smoothing:antialiased}
.dm-embed-photo{position:absolute;inset:0;overflow:hidden}
.dm-embed-photo img{width:100%;height:100%;object-fit:cover;object-position:var(--fx,50%) var(--fy,50%);display:block}
.dm-embed-drift .dm-embed-photo img{animation:dm-embed-drift 20s ease-in-out infinite alternate;transform-origin:var(--fx,50%) var(--fy,50%)}
@keyframes dm-embed-drift{from{transform:scale(1)}to{transform:scale(1.07)}}
.dm-embed-fallback{background:radial-gradient(120% 90% at 20% 10%,var(--dm-glow1,#5a3442),transparent 60%),radial-gradient(100% 80% at 90% 90%,var(--dm-glow2,#7a4a52),transparent 60%),rgb(var(--dm-ink))}
/* The doors' seam fades out before the words, as on the deck. */
.dm-embed-cover{background:repeating-linear-gradient(135deg,color-mix(in srgb,var(--dm-accent) 9%,transparent) 0 1px,transparent 1px 14px),linear-gradient(180deg,color-mix(in srgb,var(--dm-accent) 60%,transparent) 0 26%,transparent 44%) 50% 0/1px 100% no-repeat,rgb(var(--dm-ink))}
.dm-embed-scrim{position:absolute;inset:0;background:linear-gradient(180deg,rgb(var(--dm-ink) / .35) 0%,rgb(var(--dm-ink) / .05) 30%,rgb(var(--dm-ink) / .4) 58%,rgb(var(--dm-ink) / var(--dm-scrim)) 100%)}
.dm-embed-body{position:absolute;inset:0;box-sizing:border-box;display:flex;flex-direction:column;justify-content:flex-end;gap:.55em;padding:1.2em 1.3em 1em}
.dm-embed-text{display:flex;flex-direction:column;gap:.3em;min-width:0}
.dm-embed-eyebrow{margin:0;font-family:var(--dm-body);font-size:.68em;font-weight:500;letter-spacing:.26em;text-transform:uppercase;color:var(--dm-label);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dm-embed .dm-headline{margin:0;font-family:var(--dm-display);font-style:var(--dm-flourish);font-weight:500;font-size:1.9em;line-height:1.05;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.dm-embed .dm-counting{display:flex;flex-direction:column;gap:.25em}
.dm-embed .dm-timer{font-family:var(--dm-digits);font-weight:var(--dm-digits-weight);font-variant-numeric:tabular-nums;margin:0}
.dm-embed .dm-count{display:flex;align-items:flex-start;gap:.5em}
.dm-embed .dm-unit{display:flex;flex-direction:column;align-items:flex-start;min-width:2.2em}
.dm-embed .dm-num{font-size:2.2em;line-height:1}
.dm-embed .dm-lbl{font-family:var(--dm-body);font-weight:400;font-size:max(.6em,9px);letter-spacing:.22em;text-transform:uppercase;color:var(--dm-label);margin-top:.35em}
.dm-embed .dm-short{display:none}
.dm-embed .dm-sep{font-size:1.6em;line-height:1.3;color:var(--dm-accent)}
.dm-embed .dm-big,.dm-embed .dm-quiet,.dm-embed .dm-split-days{display:flex;align-items:baseline;gap:.35em}
.dm-embed .dm-split{display:flex;align-items:baseline;gap:.8em;flex-wrap:wrap}
.dm-embed .dm-big-num,.dm-embed .dm-split-num{font-size:2.8em;line-height:1}
.dm-embed .dm-quiet-num{font-size:2.2em;line-height:1}
.dm-embed .dm-big-unit,.dm-embed .dm-quiet-unit,.dm-embed .dm-split-word{font-family:var(--dm-display);font-style:var(--dm-flourish);font-size:1.15em}
.dm-embed .dm-clock{display:flex;align-items:center;gap:.5em;font-size:1.05em;letter-spacing:.06em}
.dm-embed .dm-clock-rule{width:1.2em;height:1px;background:var(--dm-accent)}
.dm-embed .dm-words{font-family:var(--dm-display);font-style:var(--dm-flourish);font-size:1.25em;line-height:1.2}
.dm-embed .dm-when,.dm-embed .dm-since{margin:0;font-size:max(.74em,11px);letter-spacing:.08em;color:var(--dm-label)}
.dm-embed .dm-arrival{display:none;flex-direction:column;gap:.25em}
.dm-embed .dm-arrived{margin:0;font-family:var(--dm-display);font-style:var(--dm-flourish);font-size:1.6em;line-height:1.1;color:var(--dm-accent-soft,var(--dm-text))}
.dm-embed[data-state='arrived'] .dm-counting{display:none}
.dm-embed[data-state='arrived'] .dm-arrival{display:flex}
/* On the day (M34): only what is happening and what comes next, one line each. */
.dm-embed .dm-day{display:none;flex-direction:column;gap:.2em}
.dm-embed[data-state='day'] .dm-day{display:flex}
.dm-embed[data-state='day'] .dm-counting{display:none}
.dm-embed .dm-day-label{display:none}
.dm-embed .dm-items{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:.25em}
.dm-embed .dm-item{display:none;grid-template-columns:auto minmax(0,1fr) auto;align-items:baseline;column-gap:.6em}
.dm-embed .dm-item.is-now,.dm-embed .dm-item.is-next{display:grid}
.dm-embed .dm-item-time{font-family:var(--dm-digits);font-weight:var(--dm-digits-weight);font-size:1.25em;font-variant-numeric:tabular-nums}
.dm-embed .dm-item-body{min-width:0}
.dm-embed .dm-item-title{display:block;font-size:1.05em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dm-embed .dm-item-place,.dm-embed .dm-item-text{display:none}
.dm-embed .dm-item-tag{font-size:max(.66em,10px);letter-spacing:.2em;text-transform:uppercase;color:var(--dm-label);white-space:nowrap}
.dm-embed .dm-item.is-now .dm-item-time,.dm-embed .dm-item.is-now .dm-item-tag{color:var(--dm-accent-soft,var(--dm-text))}
.dm-embed-light .dm-item.is-now .dm-item-time,.dm-embed-light .dm-item.is-now .dm-item-tag{color:rgb(var(--dm-ink))}
.dm-embed-banner .dm-day{grid-column:2;grid-row:1 / 3}
.dm-embed-foot{margin:0;display:flex;justify-content:space-between;align-items:center;gap:1em;font-size:max(.76em,11px);letter-spacing:.1em}
.dm-embed-foot a{color:inherit;text-decoration:none;position:relative;display:inline-flex;align-items:center;min-height:24px;white-space:nowrap;border-bottom:1px solid transparent}
/* A 44 px target around a small link, without making the card taller. */
.dm-embed-foot a::before{content:'';position:absolute;inset:-10px -6px}
.dm-embed-foot a:hover{border-bottom-color:currentColor}
.dm-embed-foot a:focus-visible{outline:2px solid var(--dm-accent);outline-offset:2px;border-radius:2px}
.dm-embed-open::after{content:' →';color:var(--dm-accent)}
.dm-embed-credit{opacity:.8;text-transform:uppercase;letter-spacing:.2em;font-size:.9em}
.dm-embed-photo-credit{min-width:0;text-align:right;font-size:max(.86em,11px);line-height:1.3;letter-spacing:.02em;color:var(--dm-label)}
.dm-embed-photo-credit a{display:inline;min-height:0;white-space:normal;overflow-wrap:anywhere;text-decoration:underline;text-underline-offset:2px}
/* Banner: words on the left, the countdown on the right. */
.dm-embed-banner{font-size:clamp(11px,11cqmin,16px)}
.dm-embed-banner .dm-embed-body{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:1fr auto;align-items:center;column-gap:1.4em;row-gap:.2em;padding:.9em 1.3em .7em}
.dm-embed-banner .dm-embed-text{grid-column:1;grid-row:1}
.dm-embed-banner .dm-counting,.dm-embed-banner .dm-arrival{grid-column:2;grid-row:1 / 3;align-items:flex-end}
.dm-embed-banner .dm-embed-foot{grid-column:1;grid-row:2;justify-content:flex-start}
.dm-embed-banner .dm-headline{font-size:1.6em;-webkit-line-clamp:1}
.dm-embed-banner .dm-num{font-size:1.9em}
.dm-embed-banner .dm-embed-scrim{background:linear-gradient(90deg,rgb(var(--dm-ink) / var(--dm-scrim)) 0%,rgb(var(--dm-ink) / .55) 55%,rgb(var(--dm-ink) / .8) 100%)}
@container (max-width:520px){
  .dm-embed-banner .dm-embed-body{grid-template-columns:minmax(0,1fr) auto}
  .dm-embed-banner .dm-embed-eyebrow,.dm-embed-banner .dm-when,.dm-embed-banner .dm-sep,.dm-embed-banner .dm-embed-credit,.dm-embed-banner .dm-embed-photo-credit{display:none}
  /* No room for a photographer's credit: the gradient instead of their photograph. */
  .dm-embed-banner .dm-embed-credited img{display:none}
  .dm-embed-banner .dm-headline{font-size:1.3em}
  .dm-embed-banner .dm-num{font-size:1.5em}
  .dm-embed-banner .dm-unit{min-width:0}
  /* Days alone, with their word: two bare numbers would read as a score. */
  .dm-embed-banner .dm-unit:nth-of-type(n+2){display:none}
}
/* Square: centred. */
.dm-embed-square .dm-embed-body{align-items:center;text-align:center}
.dm-embed-square .dm-embed-text,.dm-embed-square .dm-counting,.dm-embed-square .dm-arrival{align-items:center}
.dm-embed-square .dm-count,.dm-embed-square .dm-big,.dm-embed-square .dm-split,.dm-embed-square .dm-quiet{justify-content:center}
.dm-embed-square .dm-unit{align-items:center}
.dm-embed-square .dm-embed-foot{width:100%}
@container (max-width:300px){
  .dm-embed .dm-long{display:none}
  .dm-embed .dm-short{display:inline}
}
/* Light: the photograph beside the words on the theme's light colour. */
.dm-embed-light{background:var(--dm-text);color:rgb(var(--dm-ink));--dm-label:rgb(var(--dm-ink) / .78)}
.dm-embed-light .dm-embed-scrim{display:none}
/* The words take the height they need (at least 52%) and the photograph the rest, so a long
   headline shrinks the photograph instead of pushing “Open the countdown” out of the frame. */
.dm-embed-light:not(.dm-embed-banner){display:flex;flex-direction:column}
.dm-embed-light .dm-embed-photo{position:relative;inset:auto;flex:1 1 auto;min-height:0}
.dm-embed-light .dm-embed-body{position:relative;inset:auto;flex:0 0 auto;min-height:52%;justify-content:space-between;padding-top:.9em}
.dm-embed-light .dm-sep,.dm-embed-light .dm-embed-open::after,.dm-embed-light .dm-clock-rule{color:rgb(var(--dm-ink) / .78);background:none}
.dm-embed-light .dm-clock-rule{background:rgb(var(--dm-ink) / .5)}
.dm-embed-light .dm-arrived{color:rgb(var(--dm-ink))}
.dm-embed-light.dm-embed-banner .dm-embed-photo{position:absolute;inset:0 auto 0 0;width:28%;height:auto}
.dm-embed-light.dm-embed-banner .dm-embed-body{position:absolute;inset:0 0 0 28%;min-height:0}
.dm-embed-missing .dm-embed-body{top:0;left:0;flex:1;justify-content:center;align-items:center;text-align:center}
.dm-embed-quiet{margin:0;font-family:var(--dm-serif);font-style:italic;font-size:1.4em}
@media (prefers-reduced-motion: reduce){
  .dm-embed-drift .dm-embed-photo img{animation:none}
}`;

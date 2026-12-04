import type { ImageSource, PresentedDeck } from '@daymark/core';
import { DECK_CSS, TOKENS, TOKENS_CSS, esc, renderDeck } from '@daymark/presentation';
import { WIDTHS } from '@daymark/storage';

export type PageAssets = { deckScript: string; fontsCss: string };

export const DEFAULT_ASSETS: PageAssets = {
  deckScript: '/assets/deck.js',
  fontsCss: '/fonts/fonts.css',
};

/** Public pages run only our own script and styles; images may come from any https host. */
export const PAGE_CSP = [
  "default-src 'self'",
  "img-src 'self' https: data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

const mediaPath = (key: string) => `/media/${key.split('/').map(encodeURIComponent).join('/')}`;

/** Where the browser loads an image from; uploads and the library are served under `/media`. */
export function imageUrl(source: ImageSource): string {
  return source.kind === 'url' ? source.url : mediaPath(source.key);
}

/** The stored sizes of an upload or library image; an external image has only its own. */
export function imageSrcset(source: ImageSource): string | null {
  if (source.kind === 'url') return null;
  return WIDTHS.map((w) => `${mediaPath(source.key)}?w=${String(w)} ${String(w)}w`).join(', ');
}

const PAGE_CSS = `${TOKENS_CSS}
html,body{margin:0;height:100%;background:rgb(var(--dm-ink))}body{overflow:hidden}
.dm-notice{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 12px);transform:translateX(-50%);z-index:20;margin:0;padding:8px 16px;border-radius:999px;background:rgb(var(--dm-ink) / .9);color:var(--dm-cream);font:400 12px/1.4 var(--dm-sans);letter-spacing:.04em;white-space:nowrap}
.dm-missing{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:32px;text-align:center;color:var(--dm-cream);font-family:var(--dm-sans)}
.dm-missing h1{margin:0;font:italic 500 40px/1.1 var(--dm-serif)}
.dm-missing p{margin:0;color:color-mix(in srgb,var(--dm-cream) 80%,transparent)}
.dm-missing a{color:var(--dm-blush)}`;

function document(
  head: { title: string; description: string; url?: string; image?: string | null },
  body: string,
  assets: PageAssets,
  script: boolean,
): string {
  const meta = [
    `<title>${esc(head.title)}</title>`,
    `<meta name="description" content="${esc(head.description)}">`,
    `<meta property="og:title" content="${esc(head.title)}">`,
    `<meta property="og:description" content="${esc(head.description)}">`,
    `<meta property="og:type" content="website">`,
    head.url ? `<meta property="og:url" content="${esc(head.url)}">` : '',
    head.image ? `<meta property="og:image" content="${esc(head.image)}">` : '',
    head.image ? `<meta name="twitter:card" content="summary_large_image">` : '',
  ].join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="${TOKENS.ink}">
${meta}
<link rel="stylesheet" href="${esc(assets.fontsCss)}">
<style>${PAGE_CSS}${DECK_CSS}</style>
</head>
<body>
${body}
${script ? `<script type="module" src="${esc(assets.deckScript)}"></script>` : ''}
</body>
</html>`;
}

export type DeckPageOptions = {
  deck: PresentedDeck;
  now: number;
  url: URL;
  assets?: PageAssets;
  /** A line only the owner sees, such as why visitors can't open the deck. */
  notice?: string | null;
};

/** A public deck: server-rendered, then enhanced by the presentation script. */
export function deckPage({ deck, now, url, assets = DEFAULT_ASSETS, notice }: DeckPageOptions) {
  const count = deck.events.length;
  const opening = deck.events[Math.max(0, deck.opening)];
  const first = opening?.images[0];
  const image = first ? new URL(imageUrl(first.source), url).href : null;
  const description =
    deck.description ||
    (count === 1
      ? 'One moment to look forward to.'
      : `${String(count)} moments to look forward to.`);
  const body =
    renderDeck(deck, { now, imageUrl, imageSrcset }) +
    (notice ? `<p class="dm-notice" role="status">${esc(notice)}</p>` : '');
  return document({ title: deck.name, description, url: url.href, image }, body, assets, true);
}

/** The same answer for a deck that doesn't exist and one the visitor may not see. */
export function missingPage(assets: PageAssets = DEFAULT_ASSETS): string {
  return document(
    { title: 'Not here · Daymark', description: 'This deck isn’t here.' },
    `<main class="dm-missing"><h1>This deck isn’t here</h1><p>The link may be wrong, or the deck is no longer shared.</p><p><a href="/app">Sign in</a> if it’s yours.</p></main>`,
    assets,
    false,
  );
}

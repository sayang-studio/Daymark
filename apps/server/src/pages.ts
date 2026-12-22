// The HTML pages the server renders around a deck, and their content security policies.
import {
  BASE_FONTS,
  themeFonts,
  type EmbedOptions,
  type FontId,
  type ImageSource,
  type PresentedDeck,
  type PresentedEvent,
  type PresentedImage,
  type Theme,
} from '@daymark/core';
import {
  CALENDAR_CSS,
  DECK_CSS,
  EMBED_CSS,
  GUESTBOOK_CSS,
  REMIND_CSS,
  TOKENS,
  TOKENS_CSS,
  deckFonts,
  esc,
  renderDeck,
  renderEmbed,
  renderEmbedMissing,
  themeStyle,
  type CalendarOptions,
  type GuestBookOptions,
  type GuestPhotoOptions,
  type KioskOptions,
  type ReminderOptions,
} from '@daymark/presentation';
import { WIDTHS } from '@daymark/storage';

import { FAVICON_LINKS, ICON_LINKS } from './seo';
import { MASCOT_WITH_MARK } from './site';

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

/**
 * An embedded countdown (M14) and the kiosk of a deck shared by link are the pages another site
 * may frame; everything else keeps `frame-ancestors 'self'` (docs/brief.md).
 */
export const EMBED_CSP = PAGE_CSP.replace("frame-ancestors 'self'", 'frame-ancestors *');

/**
 * The management app (M42): its own script, inline styles React sets, previews of a chosen file
 * (`blob:`), photographs from any https host, the deck preview it frames and the push worker.
 */
export const ADMIN_CSP = [
  "default-src 'self'",
  "img-src 'self' https: data: blob:",
  "media-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

/** A JSON answer is never a page: nothing in it loads, and nobody frames it (M42). */
export const DATA_CSP = "default-src 'none'; frame-ancestors 'none'";

/**
 * Powerful features no Daymark page uses (M42). Fullscreen and the screen wake lock stay
 * allowed: a kiosk (M36) uses them.
 */
export const PERMISSIONS_POLICY = [
  'camera=()',
  'microphone=()',
  'geolocation=()',
  'payment=()',
  'usb=()',
  'serial=()',
  'bluetooth=()',
  'hid=()',
  'browsing-topics=()',
].join(', ');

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

/** Where the browser loads a stored size of an upload's video (M27); `null` for other images. */
export function videoUrl(source: ImageSource, format: 'mp4' | 'webm', size: number): string | null {
  if (source.kind === 'url') return null;
  return `${mediaPath(source.key)}?f=${format}&w=${String(size)}`;
}

/**
 * Stylesheets for the fonts a deck's themes use beyond the default two in `fonts.css`, which
 * every page links; each sits beside it as `<font id>.css` (written by build.mjs).
 */
export function themeFontLinks(fonts: readonly FontId[], assets: PageAssets): string {
  const dir = assets.fontsCss.replace(/[^/]*$/, '');
  return fonts
    .filter((id) => !BASE_FONTS.includes(id))
    .map((id) => `<link rel="stylesheet" href="${esc(`${dir}${id}.css`)}">`)
    .join('\n');
}

const PAGE_CSS = `${TOKENS_CSS}
html,body{margin:0;height:100%;background:rgb(var(--dm-ink))}body{overflow:hidden}
.dm-notice{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 12px);transform:translateX(-50%);z-index:20;margin:0;padding:8px 16px;border-radius:999px;background:rgb(var(--dm-ink) / .9);color:var(--dm-cream);font:400 12px/1.4 var(--dm-sans);letter-spacing:.04em;white-space:nowrap}
.dm-missing{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:32px;text-align:center;color:var(--dm-cream);font-family:var(--dm-sans)}
.dm-missing h1{margin:0;font:italic 500 40px/1.1 var(--dm-serif)}
.dm-missing p{margin:0;color:color-mix(in srgb,var(--dm-cream) 80%,transparent)}
.dm-missing a{color:var(--dm-blush)}
.dm-missing img{width:112px;height:auto;margin-bottom:6px}
.dm-gate{min-height:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:center;padding:32px 20px;background:linear-gradient(180deg,rgb(var(--dm-ink)) 0%,var(--dm-plum) 38%,var(--dm-rose) 70%,rgb(var(--dm-ink)) 100%);color:var(--dm-cream);font-family:var(--dm-sans);overflow:auto}
.dm-gate-card{width:100%;max-width:380px;display:flex;flex-direction:column;gap:18px;text-align:center}
.dm-gate-eyebrow{margin:0;font-size:12px;letter-spacing:.28em;text-transform:uppercase;color:var(--dm-blush)}
.dm-gate h1{margin:0;font:italic 500 44px/1.05 var(--dm-serif)}
.dm-gate p{margin:0;line-height:1.55;color:color-mix(in srgb,var(--dm-cream) 85%,transparent)}
.dm-gate form{display:flex;flex-direction:column;gap:12px;margin-top:8px;text-align:left}
.dm-gate label{font-size:13px;letter-spacing:.06em}
.dm-gate input{width:100%;box-sizing:border-box;height:52px;border-radius:14px;border:1px solid color-mix(in srgb,var(--dm-cream) 30%,transparent);background:color-mix(in srgb,var(--dm-cream) 8%,transparent);color:var(--dm-cream);font:400 16px var(--dm-sans);padding:0 18px;letter-spacing:.2em}
.dm-gate input:focus{outline:2px solid var(--dm-gold);outline-offset:2px}
.dm-gate button{height:52px;border:0;border-radius:14px;background:var(--dm-cream);color:rgb(var(--dm-ink));font:500 13px var(--dm-sans);letter-spacing:.22em;text-transform:uppercase;cursor:pointer}
.dm-gate button:focus-visible{outline:2px solid var(--dm-gold);outline-offset:2px}
.dm-gate .dm-gate-error{color:var(--dm-cream);background:rgb(var(--dm-ink) / .55);border-radius:10px;padding:10px 14px;font-size:14px}
.dm-gate a{color:var(--dm-blush)}
.dm-gate-themed{background:linear-gradient(180deg,rgb(var(--dm-ink)) 0%,var(--dm-glow1) 40%,var(--dm-glow2) 72%,rgb(var(--dm-ink)) 100%);color:var(--dm-text);font-family:var(--dm-body)}
.dm-gate-themed h1{font:var(--dm-flourish) 500 44px/1.05 var(--dm-display)}
.dm-gate-themed .dm-gate-eyebrow,.dm-gate-themed a{color:var(--dm-accent-soft)}
.dm-gate-themed p{color:color-mix(in srgb,var(--dm-text) 88%,transparent)}
.dm-gate-themed input{font-family:var(--dm-body);color:var(--dm-text);border-color:color-mix(in srgb,var(--dm-text) 30%,transparent);background:color-mix(in srgb,var(--dm-text) 8%,transparent)}
.dm-gate-themed input:focus,.dm-gate-themed button:focus-visible{outline-color:var(--dm-accent)}
.dm-gate-themed button{background:var(--dm-text);font-family:var(--dm-body)}
.dm-gate-themed .dm-gate-error{color:var(--dm-text)}
.dm-install{position:fixed;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom,0px) + 12px);z-index:30;max-width:480px;margin:0 auto;box-sizing:border-box;display:flex;align-items:center;gap:12px;padding:10px 6px 10px 14px;border-radius:18px;background:rgb(var(--dm-ink) / .9);border:1px solid color-mix(in srgb,var(--dm-cream) 18%,transparent);color:var(--dm-cream);font:400 13px/1.45 var(--dm-sans)}
.dm-install[hidden]{display:none}
.dm-install p{margin:0;flex:1}
.dm-install strong{font-weight:500}
.dm-install>svg{flex-shrink:0;color:var(--dm-gold)}
.dm-install button{width:44px;height:44px;flex-shrink:0;border:0;border-radius:50%;background:transparent;color:inherit;display:flex;align-items:center;justify-content:center;cursor:pointer}
.dm-install button:focus-visible{outline:2px solid var(--dm-gold);outline-offset:-2px}
body.dm-hinted .dm-content{padding-bottom:calc(env(safe-area-inset-bottom,0px) + 128px)}`;

/** A deck page as an installable app: its manifest, Home Screen icon and name (M19). */
export type InstallLinks = {
  /** The deck's address, `/d/<ref>`, which the hint remembers its dismissal by. */
  deckPath: string;
  manifest: string;
  appleIcon: string;
  title: string;
};

function installHead(install: InstallLinks): string {
  return [
    FAVICON_LINKS,
    `<link rel="apple-touch-icon" href="${esc(install.appleIcon)}">`,
    // Credentials, so the owner and visitors past the gate get it too.
    `<link rel="manifest" href="${esc(install.manifest)}" crossorigin="use-credentials">`,
    '<meta name="mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
    `<meta name="apple-mobile-web-app-title" content="${esc(install.title)}">`,
    // Tells the deck script to register the offline worker.
    '<meta name="daymark-offline" content="on">',
  ].join('\n');
}

/** The iOS hint, hidden until the deck script finds Safari on an iPhone or iPad (M19). */
function installHint(install: InstallLinks): string {
  return `<aside class="dm-install" data-install-hint="${esc(install.deckPath)}" aria-label="Keep this deck on your Home Screen" hidden>
<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>
<p>Keep this deck one tap away: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>. It opens full screen and counts even offline.</p>
<button type="button" aria-label="Dismiss"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
</aside>`;
}

function document(
  head: {
    title: string;
    description: string;
    url?: string;
    image?: string | null;
    /** The fonts the page's deck uses; the default two always load. */
    fonts?: readonly FontId[];
    themeColor?: string;
    /** A deck's own manifest and icon, in place of Daymark's. */
    install?: InstallLinks | null;
    /** A discoverable deck (M30): indexable, at its canonical address, with structured data. */
    discover?: DiscoverHead | null;
  },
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
<meta name="robots" content="${head.discover ? 'index, follow, max-image-preview:large' : 'noindex, nofollow'}">
<meta name="theme-color" content="${esc(head.themeColor ?? TOKENS.ink)}">
${meta}
${head.discover ? `<link rel="canonical" href="${esc(head.discover.canonical)}">\n${head.discover.structuredData}` : ''}
${head.install ? installHead(head.install) : ICON_LINKS}
<link rel="stylesheet" href="${esc(assets.fontsCss)}">
${themeFontLinks(head.fonts ?? [], assets)}
<style>${PAGE_CSS}${DECK_CSS}${CALENDAR_CSS}${REMIND_CSS}${GUESTBOOK_CSS}</style>
</head>
<body>
${body}
${script ? `<script type="module" src="${esc(assets.deckScript)}"></script>` : ''}
</body>
</html>`;
}

/** What a discoverable deck's page adds to its head (M30). */
export type DiscoverHead = { canonical: string; structuredData: string };

/** What a shared link says about itself in previews: its title, words, picture and address. */
export type ShareMeta = { title: string; description: string; image: string | null; url: string };

export type DeckPageOptions = {
  deck: PresentedDeck;
  now: number;
  url: URL;
  /** The link preview's words and card; without it, the deck's name and first photograph. */
  share?: ShareMeta | null;
  assets?: PageAssets;
  /** A line only the owner sees, such as why visitors can't open the deck. */
  notice?: string | null;
  /** “Add to calendar” for its moments; left out of demos. */
  calendar?: CalendarOptions | null;
  /** Its manifest, icon and the iOS hint, for a deck at its own address; left out of demos. */
  install?: InstallLinks | null;
  /** Set only for a discoverable deck (M30): search engines may index it. */
  discover?: DiscoverHead | null;
  /** The bell (M24), for a deck shared by link; left out of demos and password decks. */
  reminders?: ReminderOptions | null;
  /** TV and kiosk mode (M36): no controls, moving on by itself, reloading when the deck changes. */
  kiosk?: KioskOptions | null;
  /** “Report this deck” (M38), for visitors of a deck shared by link. */
  reportHref?: string | null;
  /** The guest book (M32), while the instance and the deck allow it; never in a kiosk. */
  guestBook?: GuestBookOptions | null;
  guestPhotos?: GuestPhotoOptions | null;
};

/** A public deck: server-rendered, then enhanced by the presentation script. */
export function deckPage({
  deck,
  now,
  url,
  assets = DEFAULT_ASSETS,
  notice,
  calendar = null,
  share = null,
  install = null,
  discover = null,
  reminders = null,
  kiosk = null,
  reportHref = null,
  guestBook = null,
  guestPhotos = null,
}: DeckPageOptions) {
  const count = deck.events.length;
  const opening = deck.events[Math.max(0, deck.opening)];
  const first = opening?.images[0] ?? deck.backdrop?.images[0];
  const image = first ? new URL(imageUrl(first.source), url).href : null;
  const description =
    deck.description ||
    (count === 1
      ? 'One moment to look forward to.'
      : `${String(count)} moments to look forward to.`);
  const body =
    renderDeck(deck, {
      now,
      imageUrl,
      imageSrcset,
      videoUrl,
      calendar,
      reminders,
      kiosk,
      reportHref,
      guestBook: kiosk ? null : guestBook,
      guestPhotos: kiosk ? null : guestPhotos,
    }) +
    (notice ? `<p class="dm-notice" role="status">${esc(notice)}</p>` : '') +
    // The owner's notice sits where the hint would; they don't need the hint, nor does a TV.
    (install && !notice && !kiosk ? installHint(install) : '');
  return document(
    {
      title: share?.title ?? deck.name,
      description: share?.description ?? description,
      url: share?.url ?? url.href,
      image: share ? share.image : image,
      fonts: deckFonts(deck),
      ...(opening ? { themeColor: opening.theme.ink } : {}),
      install,
      discover,
    },
    body,
    assets,
    true,
  );
}

/** The same answer for a deck that doesn't exist and one the visitor may not see. */
export function missingPage(assets: PageAssets = DEFAULT_ASSETS): string {
  return document(
    { title: 'Not here · Daymark', description: 'This deck isn’t here.' },
    `<main class="dm-missing"><img src="${MASCOT_WITH_MARK}" alt="" width="112" height="138"><h1>This deck isn’t here</h1><p>The link may be wrong, or the deck is no longer shared.</p><p><a href="/app">Sign in</a> if it’s yours.</p></main>`,
    assets,
    false,
  );
}

export type GatePageOptions = {
  name: string;
  moments: number;
  /** Where the form posts: the deck's own address. */
  action: string;
  error?: string | null;
  assets?: PageAssets;
  /** The neutral card a password deck shows in link previews. */
  image?: string | null;
  /** The deck's own theme (M28): its ink, glow and fonts, in place of Classic's. */
  theme?: Theme | null;
};

/** What a visitor sees before a password-protected deck: its name, and a password field. */
export function gatePage({
  name,
  moments,
  action,
  error = null,
  assets = DEFAULT_ASSETS,
  image = null,
  theme = null,
}: GatePageOptions) {
  const count = moments === 1 ? '1 moment' : `${String(moments)} moments`;
  const look = theme ? ` dm-gate-themed" style="${themeStyle(theme)}` : '';
  const body = `<main class="dm-gate${look}"><div class="dm-gate-card">
<p class="dm-gate-eyebrow">A private deck · ${esc(count)}</p>
<h1>${esc(name)}</h1>
<p>Someone shared this deck with you. Enter the password they gave you to open it.</p>
<form method="post" action="${esc(action)}">
${error ? `<p class="dm-gate-error" role="alert" id="gate-error">${esc(error)}</p>` : ''}
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required maxlength="128" autofocus${error ? ' aria-invalid="true" aria-describedby="gate-error"' : ''}>
<button type="submit">Open deck</button>
</form>
<p>Is this your deck? <a href="/app">Sign in</a></p>
</div></main>`;
  return document(
    {
      title: `${name} · Daymark`,
      description: 'A deck shared with a password.',
      image,
      ...(theme ? { fonts: themeFonts(theme), themeColor: theme.ink } : {}),
    },
    body,
    assets,
    false,
  );
}

export type ReminderPageOptions = {
  eyebrow: string;
  title: string;
  text: string;
  /** The page's one button, posting `do` back to `path`; `null` for none. */
  action: { path: string; button: string; do: 'confirm' | 'stop' } | null;
  link?: { href: string; label: string };
  assets?: PageAssets;
};

/** The page a reminder's link opens (M24): start a visitor's mail reminders, or stop them. */
export function reminderPage({
  eyebrow,
  title,
  text,
  action,
  link,
  assets = DEFAULT_ASSETS,
}: ReminderPageOptions): string {
  const form = action
    ? `<form method="post" action="${esc(action.path)}"><input type="hidden" name="do" value="${action.do}"><button type="submit">${esc(action.button)}</button></form>`
    : '';
  const body = `<main class="dm-gate"><div class="dm-gate-card">
<p class="dm-gate-eyebrow">${esc(eyebrow)}</p>
<h1>${esc(title)}</h1>
<p>${esc(text)}</p>
${form}
${link ? `<p><a href="${esc(link.href)}">${esc(link.label)}</a></p>` : ''}
</div></main>`;
  return document({ title: `${title} · Daymark`, description: title }, body, assets, false);
}

export type EmbedPageOptions = EmbedOptions & {
  /** The moment, or `null` when visitors may not see it: then the quiet “not available” card. */
  event: PresentedEvent | null;
  /** The deck's first photograph (M44), for a moment without one of its own. */
  fallbackImage?: PresentedImage | null;
  deckName: string;
  now: number;
  /** Absolute addresses: the page is shown inside another site. */
  href: string;
  creditHref: string | null;
  assets?: PageAssets;
};

/** One moment's countdown, made for an iframe on another website. */
export function embedPage({
  event,
  fallbackImage = null,
  deckName,
  now,
  href,
  creditHref,
  size,
  style,
  assets = DEFAULT_ASSETS,
}: EmbedPageOptions): string {
  const body = event
    ? renderEmbed(event, {
        now,
        size,
        style,
        imageUrl,
        imageSrcset,
        deckName,
        href,
        creditHref,
        fallbackImage,
      })
    : renderEmbedMissing({ size, style });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(event ? `${event.headline} · ${deckName}` : 'Not available · Daymark')}</title>
<link rel="stylesheet" href="${esc(assets.fontsCss)}">
${event ? themeFontLinks(themeFonts(event.theme), assets) : ''}
<style>${TOKENS_CSS}${EMBED_CSS}</style>
</head>
<body>
${body}
${event ? `<script type="module" src="${esc(assets.deckScript)}"></script>` : ''}
</body>
</html>`;
}

// What the public site's pages share: the landing page, the use-case pages and the self-hosting
// page (docs/design.md, Management → Landing page and Content pages). Script-free, with the
// management look inlined so each page paints without waiting for a stylesheet.

import { esc } from '@daymark/presentation';

import type { PageAssets } from './pages';
import { ICON_LINKS, SOCIAL_CARD } from './seo';

export const SOURCE = 'https://github.com/sayang-studio/Daymark';
export const GUIDE = `${SOURCE}/blob/main/docs/self-hosting.md`;
/** The studio that makes Daymark, and its mascot, drawn in `landing/sayang.svg`. */
export const STUDIO = 'https://sayang.fobr.dk/';
export const MASCOT = '/assets/landing/sayang.svg';
/** The mascot holding Daymark's mark, for the page that says a deck isn't here. */
export const MASCOT_WITH_MARK = '/assets/landing/sayang-daymark.svg';

/** The use-case pages, in the order the site lists them. */
export const USE_CASE_LINKS = [
  { slug: 'birthday', name: 'Birthday' },
  { slug: 'wedding', name: 'Wedding' },
  { slug: 'trip', name: 'Trip' },
  { slug: 'christmas', name: 'Christmas' },
  { slug: 'reunion', name: 'Reunion' },
] as const;

export type UseCaseSlug = (typeof USE_CASE_LINKS)[number]['slug'];

/**
 * What this instance offers, for the public pages (M40): they promise only what an admin left on
 * and what the server is set up for.
 */
export type SiteFeatures = {
  /** Reminders by the browser's notifications (VAPID keys). */
  reminders: boolean;
  /** Reminders by mail as well (VAPID keys and mail: reminders exist only with the keys). */
  mail: boolean;
  guestBooks: boolean;
  guestPhotos: boolean;
  /** The `/mcp` endpoint for AI assistants (M41). */
  mcp: boolean;
  /** Sign-in providers with keys (M35): `google`, `facebook`, `github`. */
  providers: readonly string[];
  /** Video and Live Photo backgrounds can be prepared (M27). */
  video: boolean;
  /** The image sources an admin left on (and uploads only with storage). */
  images: { uploads: boolean; library: boolean; urls: boolean };
};

/** Everything on: for tests and for pages that don't depend on the instance. */
export const ALL_FEATURES: SiteFeatures = {
  reminders: true,
  mail: true,
  guestBooks: true,
  guestPhotos: true,
  mcp: true,
  providers: ['google'],
  video: true,
  images: { uploads: true, library: true, urls: true },
};

// Fallbacks shaped like the web fonts: Georgia and Arial scaled to Cormorant's and Jost's widths
// and line metrics, so the page doesn't reflow when the fonts swap in. Measured in Chrome on macOS
// from the same sentence in both faces. Inline on purpose: from fonts.css Chrome lays the first
// frame out in plain Georgia before it picks them up, and the headline still jumps a line.
const FALLBACK_FACES = (
  [
    ['Cormorant Fallback', 'normal', 'Georgia', '86.66%', '106.16%', '33.46%', 400],
    ['Cormorant Fallback', 'normal', 'Georgia', '89.36%', '102.95%', '32.45%', 500],
    ['Cormorant Fallback', 'italic', 'Georgia Italic', '79.4%', '115.87%', '36.52%', 500],
    ['Jost Fallback', 'normal', 'Arial', '96.04%', '111.41%', '39.57%', 400],
    ['Jost Fallback', 'normal', 'Arial', '100.06%', '106.94%', '37.98%', 500],
  ] as const
)
  .map(
    ([family, style, local, size, ascent, descent, weight]) =>
      `@font-face{font-family:'${family}';font-style:${style};font-weight:${String(weight)};src:local('${local}');size-adjust:${size};ascent-override:${ascent};descent-override:${descent};line-gap-override:0%}`,
  )
  .join('');

// The management look, as on the canvas; the admin app defines the same tokens in its own CSS.
export const SITE_CSS = `
${FALLBACK_FACES}
:root{--paper:#f7f1ec;--surface:#fffcf9;--line:#e6d9d2;--line-strong:#d9cbc3;--wash:#efe6e0;--ink:#2e1f24;--muted:#4f3f45;--soft:#6b5960;--rose:#9e4f68;--rose-deep:#7d3a50;--brass:#c48a35;--earth:#8a5a3a;--cream:#fbf3ef;--blush:#f6d9d8;--gold-soft:#f0c896;--code:#f6e9e4;--code-muted:#b9a3a9;--white:#fff;--frame:#1c1216;--serif:'Cormorant Garamond','Cormorant Fallback',Georgia,serif;--sans:'Jost','Jost Fallback',system-ui,sans-serif}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font-family:var(--sans);-webkit-font-smoothing:antialiased;font-variant-numeric:lining-nums}
a{color:var(--rose)}a:hover{color:var(--rose-deep)}
a:focus-visible{outline:2px solid var(--rose);outline-offset:3px;border-radius:6px}
.wrap{max-width:1240px;margin:0 auto;padding-left:32px;padding-right:32px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:48px;padding:0 24px;border-radius:999px;font:500 15px var(--sans);text-decoration:none;white-space:nowrap}
.btn-primary{background:var(--rose);color:var(--white)}.btn-primary:hover{background:var(--rose-deep);color:var(--white)}
.btn-quiet{background:transparent;color:var(--ink);border:1px solid var(--line-strong)}.btn-quiet:hover{background:var(--wash);color:var(--ink)}
.btn-light{background:var(--cream);color:var(--ink)}.btn-light:hover{background:var(--white);color:var(--ink)}
.top{display:flex;flex-wrap:wrap;gap:20px;align-items:center;justify-content:space-between;padding-top:28px;padding-bottom:28px}
.mark{display:flex;align-items:center;gap:10px;text-decoration:none;color:var(--ink)}
.mark span{font:italic 500 28px var(--serif)}
.top nav{display:flex;flex-wrap:wrap;gap:8px 28px;align-items:center}
.navlink{color:var(--muted);text-decoration:none;font-size:15px;min-height:44px;display:inline-flex;align-items:center}.navlink:hover,.navlink[aria-current]{color:var(--ink)}
.eyebrow{margin:0;font-size:12px;letter-spacing:.32em;text-transform:uppercase;color:var(--earth)}
/* The eyebrow is part of the h1, so the heading says what the page is; it keeps the eyebrow's look. */
h1 .eyebrow{display:block;margin-bottom:28px;font:400 12px/normal var(--sans)}
h1{margin:0;font:500 clamp(44px,5.4vw,76px)/1 var(--serif);letter-spacing:-.01em;text-wrap:balance}
h1 em{color:var(--rose)}
.lead{margin:0;font-size:19px;line-height:1.6;color:var(--muted);max-width:560px;text-wrap:pretty}
.actions{display:flex;flex-wrap:wrap;gap:12px}
.band{background:var(--surface);border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
h2{margin:0;font:500 52px/1.05 var(--serif);text-wrap:balance}
h3{margin:0;font-size:21px;font-weight:500}
.terminal{background:var(--ink);color:var(--code);border-radius:18px;padding:28px 32px;font-size:14px;line-height:1.9;overflow-x:auto}
.terminal pre{margin:0;white-space:pre}
.terminal code,code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.terminal .c{color:var(--code-muted)}.terminal .u{color:var(--gold-soft)}
.closing{position:relative;overflow:hidden;background:var(--ink);color:var(--cream)}
.closing .wrap{position:relative;padding-top:112px;padding-bottom:112px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:28px}
.closing h2{font:italic 500 clamp(36px,4.6vw,60px)/1.05 var(--serif)}
.qa{margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:36px 48px}
.qa>div{display:flex;flex-direction:column;gap:10px;padding-top:20px;border-top:1px solid var(--line)}
.qa dt{font-size:19px;font-weight:500}
.qa dd{margin:0;font-size:16px;line-height:1.65;color:var(--muted)}
footer{display:flex;flex-wrap:wrap;gap:20px;justify-content:space-between;align-items:center;padding-top:36px;padding-bottom:36px;font-size:14px;color:var(--soft)}
footer nav{display:flex;gap:8px 24px;flex-wrap:wrap}
footer a{display:inline-flex;align-items:center;min-height:44px}
footer .by{display:flex;flex-direction:column;gap:2px}
footer .studio{gap:10px}
footer .studio img{width:36px;height:34px}
.links{all:unset;display:contents}
.menu{display:none}
@media (max-width:760px){.top,.top nav{flex-wrap:nowrap;gap:10px}.top{padding-top:16px;padding-bottom:16px}.menu{display:flex;align-items:center;justify-content:center;width:48px;height:48px;padding:0;border:1px solid var(--line-strong);border-radius:50%;background:none;color:var(--ink)}
.links{all:revert;position:absolute;inset:72px 20px auto auto;margin:0;min-width:210px;padding:8px 20px;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:18px;box-shadow:0 18px 40px #2e1f2429}.links a{display:flex;min-height:48px;font-size:17px}}
@media (max-width:560px){.wrap{padding-left:20px;padding-right:20px}h2{font-size:40px}}`;

const MARK = `<svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="13" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M14 5v18M5 14h18" style="stroke:var(--brass)" stroke-width="1.2"/><circle cx="14" cy="14" r="3" style="fill:var(--rose)"/></svg>`;

export type SitePage = {
  /** The page's path from the base URL, such as `/countdown/birthday`. */
  path: string;
  title: string;
  description: string;
  baseUrl: URL;
  /** Whether search engines may index it (the instance setting). */
  indexed: boolean;
  assets: PageAssets;
  /** The page's own styles, after the shared ones. */
  css: string;
  /** Extra head lines: preloads, structured data. */
  head?: string;
  /** Link previews' headline when it differs from the title. */
  ogTitle?: string;
};

/** Structured data in a script element; `<` can't close the element it sits in. */
export function jsonLd(data: unknown): string {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

/** The head every page of the public site carries. */
export function siteHead(page: SitePage): string {
  const url = new URL(page.path, page.baseUrl).href;
  const image = new URL(SOCIAL_CARD.path, page.baseUrl).href;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#f7f1ec">
<meta name="robots" content="${page.indexed ? 'index, follow, max-image-preview:large' : 'noindex, nofollow'}">
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:site_name" content="Daymark">
<meta property="og:title" content="${esc(page.ogTitle ?? page.title)}">
<meta property="og:description" content="${esc(page.description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:width" content="${String(SOCIAL_CARD.width)}">
<meta property="og:image:height" content="${String(SOCIAL_CARD.height)}">
<meta property="og:image:alt" content="Daymark: a countdown over a photograph of the northern lights">
<meta name="twitter:card" content="summary_large_image">
${ICON_LINKS}
${page.head ?? ''}
<link rel="stylesheet" href="${esc(page.assets.fontsCss)}">
<style>${`${SITE_CSS}${page.css}`.replace(/\/\*.*?\*\/\n?/gs, '')}</style>
</head>`;
}

/** The header: the mark, the main links and the way in, which depends on sign-up. */
export function siteHeader(
  canJoin: boolean,
  links: { how: string; selfHost: string; current?: 'self-hosting' },
): string {
  const current = links.current === 'self-hosting' ? ' aria-current="page"' : '';
  // On a phone the links are a popover behind the menu button, which needs no script; on a wider
  // screen the same links stand in the row.
  return `<header class="wrap top">
<a class="mark" href="/">${MARK}<span>Daymark</span></a>
<nav aria-label="Main">
<div class="links" id="links" popover>
<a class="navlink" href="${links.how}">How it works</a>
<a class="navlink" href="${links.selfHost}"${current}>Self-hosting</a>
<a class="navlink" href="${SOURCE}">Source code</a>
${canJoin ? '<a class="navlink" href="/app">Sign in</a>' : ''}</div>
<a class="btn btn-primary" href="/app">${canJoin ? 'Create a deck' : 'Sign in'}</a>
<button class="menu" popovertarget="links" aria-label="Menu"><svg width="20" height="20" aria-hidden="true"><path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" stroke-width="1.6"/></svg></button>
</nav>
</header>`;
}

/** The footer: every content page, the guide and the source, so each page links to the rest. */
export function siteFooter(): string {
  const cases = USE_CASE_LINKS.map(
    (u) => `<a href="/countdown/${u.slug}">${u.name} countdown</a>`,
  ).join('');
  return `<footer class="wrap">
<div class="by"><span>Daymark · self-hosted countdowns</span><a class="studio" href="${STUDIO}"><img src="${MASCOT}" alt="" width="36" height="34">Made with love by Sayang Studio</a></div>
<nav aria-label="Footer">${cases}<a href="/self-hosting">Self-hosting</a><a href="${GUIDE}">Documentation</a><a href="${SOURCE}">Source code</a><a href="${SOURCE}/blob/main/LICENSE">MIT license</a><a href="/privacy">Privacy</a></nav>
</footer>`;
}

/**
 * The faces above the fold, preloaded so they are ready for the first paint instead of starting
 * when the stylesheet arrives: the headline's, the text's and the buttons' (Jost 500), plus any a
 * page adds, such as the landing page's countdown numbers (Cormorant 400). A face that only swaps
 * in after the first paint changes the letters under the reader's eyes, fallback or not.
 */
export function fontPreloads(assets: PageAssets, extra: readonly string[] = []): string {
  const fonts = assets.fontsCss.replace(/[^/]*$/, '');
  return [
    'cormorant-garamond-latin-500-normal',
    'cormorant-garamond-latin-500-italic',
    'jost-latin-400-normal',
    'jost-latin-500-normal',
    ...extra,
  ]
    .map(
      (f) =>
        `<link rel="preload" href="${esc(fonts + f)}.woff2" as="font" type="font/woff2" crossorigin>`,
    )
    .join('\n');
}

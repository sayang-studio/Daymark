// What search engines and browsers ask a site for: robots.txt, the sitemap, the icons and the
// manifest. Indexing is an instance setting, off by default (docs/brief.md); public decks answer
// `noindex` unless they are discoverable (M30), which is a setting of its own.

import type { InstanceSettings } from '@daymark/core';
import { esc } from '@daymark/presentation';

/** Pages search engines may list when indexing is on, as paths from the base URL. */
export const INDEXED_PAGES: readonly string[] = [
  '/',
  '/countdown/birthday',
  '/countdown/wedding',
  '/countdown/trip',
  '/countdown/christmas',
  '/countdown/reunion',
  '/self-hosting',
  '/privacy',
];

/**
 * Files at the site root, built from `icons/` (build.mjs copies the same list). On Workers the
 * assets binding answers them before the app runs; on Node the app serves them.
 */
export const SITE_FILES: readonly string[] = [
  '/favicon.ico',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/manifest.webmanifest',
  '/social-card.png',
  // The offline worker for decks (M19), built by build.mjs from packages/presentation/src/sw.ts.
  '/deck-sw.js',
];

/** The 1200 × 630 picture link previews show for the landing page. */
export const SOCIAL_CARD = { path: '/social-card.png', width: 1200, height: 630 } as const;

/** The tab icons every Daymark page carries. */
export const FAVICON_LINKS = [
  '<link rel="icon" href="/favicon.ico" sizes="32x32">',
  '<link rel="icon" href="/icon.svg" type="image/svg+xml">',
].join('\n');

/** The icon and manifest links of every page but a deck's, which has its own (M19). */
export const ICON_LINKS = [
  FAVICON_LINKS,
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
  '<link rel="manifest" href="/manifest.webmanifest">',
].join('\n');

/** Whether search engines may index the site: only with the setting and a landing page to show. */
export function indexable(settings: InstanceSettings): boolean {
  return settings.searchIndexing && settings.landingPage;
}

/** Whether search engines may read the site at all: for its own pages or discoverable decks. */
export function crawlable(settings: InstanceSettings): boolean {
  return indexable(settings) || settings.discoverableDecks;
}

/**
 * The privacy policy stays open to crawlers whatever the settings: Google and Meta fetch it before
 * they let the instance offer sign-in with them, and refuse a page robots.txt keeps out. It still
 * answers `noindex` unless the site is indexed.
 */
const ALWAYS_OPEN = 'Allow: /privacy$';

/**
 * robots.txt: everything off limits but the privacy policy; or the public pages open with the
 * sitemap beside them; or, while only discoverable decks are allowed (M30), those decks' pages and
 * cards alone.
 */
export function robotsTxt(
  baseUrl: URL,
  settings: InstanceSettings,
  deckPaths: readonly string[] = [],
): string {
  if (!crawlable(settings)) return `User-agent: *\n${ALWAYS_OPEN}\nDisallow: /\n`;
  const sitemap = `Sitemap: ${new URL('/sitemap.xml', baseUrl).href}`;
  if (!indexable(settings)) {
    // The longest matching rule wins, so each deck's own lines beat the `Disallow: /`.
    const allow = deckPaths.flatMap((path) => [
      `Allow: ${path}$`,
      `Allow: ${path}/card.jpg`,
      `Allow: ${path}/*/card.jpg`,
    ]);
    return ['User-agent: *', ALWAYS_OPEN, ...allow, 'Disallow: /', '', sitemap, ''].join('\n');
  }
  // Decks stay crawlable so crawlers read their `noindex`; a disallowed page can still be listed.
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /app$',
    'Disallow: /app/',
    'Disallow: /api/',
    'Disallow: /media/',
    '',
    sitemap,
    '',
  ].join('\n');
}

/** A discoverable deck in the sitemap: its address and its preview image, as paths. */
export type SitemapDeck = { path: string; image: string | null };

/**
 * The sitemap of the indexed pages, and with discoverable decks allowed each such deck with its
 * preview image; null while search engines are kept out.
 */
export function sitemapXml(
  baseUrl: URL,
  settings: InstanceSettings,
  decks: readonly SitemapDeck[] = [],
): string | null {
  if (!crawlable(settings)) return null;
  const loc = (path: string) => esc(new URL(path, baseUrl).href);
  const pages = indexable(settings) ? INDEXED_PAGES : [];
  const urls = [
    ...pages.map((path) => `<url><loc>${loc(path)}</loc></url>`),
    ...(settings.discoverableDecks
      ? decks.map(
          (deck) =>
            `<url><loc>${loc(deck.path)}</loc>${deck.image ? `<image:image><image:loc>${loc(deck.image)}</image:loc></image:image>` : ''}</url>`,
        )
      : []),
  ].join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls}
</urlset>
`;
}

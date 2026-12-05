// What search engines and browsers ask a site for: robots.txt, the sitemap, the icons and the
// manifest. Indexing is an instance setting, off by default (docs/brief.md); public decks answer
// `noindex` either way.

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

/** robots.txt: everything off limits, or the public pages open with the sitemap beside them. */
export function robotsTxt(baseUrl: URL, settings: InstanceSettings): string {
  if (!indexable(settings)) return 'User-agent: *\nDisallow: /\n';
  // Decks stay crawlable so crawlers read their `noindex`; a disallowed page can still be listed.
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /app$',
    'Disallow: /app/',
    'Disallow: /api/',
    'Disallow: /media/',
    '',
    `Sitemap: ${new URL('/sitemap.xml', baseUrl).href}`,
    '',
  ].join('\n');
}

/** The sitemap of the indexed pages, or null while search engines are kept out. */
export function sitemapXml(baseUrl: URL, settings: InstanceSettings): string | null {
  if (!indexable(settings)) return null;
  const urls = INDEXED_PAGES.map(
    (path) => `<url><loc>${esc(new URL(path, baseUrl).href)}</loc></url>`,
  ).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

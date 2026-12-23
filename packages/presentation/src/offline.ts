// Offline decks (M19): what the service worker at /deck-sw.js keeps and how it answers. The rules
// are in docs/brief.md; this file holds them as plain functions so they run in tests, and sw.ts
// wires them to the worker's events.
//
// - Only pages under /d/ are controlled. The management app, the API, the password gate's form
//   and anything on another host never pass through it.
// - A deck page is kept only when the server marks it `X-Daymark-Offline: keep`, which it does
//   for decks anyone with the link may open. Every other answer (the gate, a missing or private
//   deck, a password deck after the gate) removes that deck's kept pages instead, except a 404
//   the server marks `X-Daymark-Offline: no-moment` (a mistyped moment link), which removes only
//   that address.
// - Pages always ask the server first; a kept copy answers only when the network fails or the
//   server errs. So a deck made private, disabled or password-protected is never shown from the
//   cache while the server can say so.
// - Scripts, fonts and photographs are stored only for a kept page (the page lists them after it
//   loads); the worker then answers them from its cache first.

import { DECK_HEADER, KEEP_HEADER, MOMENT_GONE, SAVE_HEADER } from './names';

export { DECK_HEADER, KEEP_HEADER, MOMENT_GONE, SAVE_HEADER, SW_PATH, SW_SCOPE } from './names';

const VERSION = 'v1';
export const CACHES = {
  pages: `daymark-pages-${VERSION}`,
  files: `daymark-files-${VERSION}`,
  media: `daymark-media-${VERSION}`,
} as const;
/** At most this many pages and photographs are kept; the oldest go first. */
export const MAX_PAGES = 60;
export const MAX_MEDIA = 400;

/** Files at the site root a deck page uses (its icons). */
const SITE_FILES = new Set([
  '/favicon.ico',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
]);

export type RequestKind = 'page' | 'file' | 'media' | null;

/**
 * What the worker does with a GET for `url`: a deck or moment page, a script, stylesheet, font
 * or icon, a photograph, or nothing (left to the network untouched).
 */
export function requestKind(url: URL, origin: string, method: string): RequestKind {
  if (method !== 'GET' || url.origin !== origin) return null;
  const path = url.pathname;
  // A deck (`/d/<ref>`) or one of its moments (`/d/<ref>/<id>`); cards, calendars, manifests and
  // icons under /d/ have a dot in their last part.
  if (/^\/d\/[^/.]+(\/[^/.]+)?$/.test(path)) return 'page';
  if (path.startsWith('/assets/') || path.startsWith('/fonts/') || SITE_FILES.has(path)) {
    return 'file';
  }
  // A video (M27) is fetched in parts and is large: offline, its poster shows instead.
  if (path.startsWith('/media/')) return url.searchParams.has('f') ? null : 'media';
  return null;
}

/** The deck part of a page's address (`/d/<ref>`), which its moment pages share. */
export function deckOf(url: URL): string | null {
  const ref = /^\/d\/([^/.]+)/.exec(url.pathname)?.[1];
  return ref ? `/d/${ref}` : null;
}

/**
 * What a page's answer means for the kept copy: keep it, remove the deck's pages, remove only
 * this page (`forget`), or fall back to it.
 */
export function pageVerdict(response: Response): 'keep' | 'drop' | 'forget' | 'fallback' {
  if (response.status >= 500) return 'fallback';
  if (
    response.status === 404 &&
    response.type === 'basic' &&
    response.headers.get(KEEP_HEADER) === MOMENT_GONE
  ) {
    return 'forget';
  }
  if (response.ok && response.type === 'basic' && response.headers.get(KEEP_HEADER) === 'keep') {
    return 'keep';
  }
  return 'drop';
}

/** The address of a candidate in a `srcset` best for a screen `target` pixels wide. */
export function pickSource(srcset: string, target: number): string | null {
  const candidates = srcset
    .split(',')
    .map((part) => {
      const [url, width] = part.trim().split(/\s+/);
      return { url, width: Number.parseInt(width ?? '', 10) };
    })
    .filter((c): c is { url: string; width: number } => !!c.url && c.width > 0)
    .sort((a, b) => a.width - b.width);
  return (candidates.find((c) => c.width >= target) ?? candidates.at(-1))?.url ?? null;
}

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** The worker's answers, given the browser's cache storage and fetch (fakes in tests). */
export function offlineWorker({
  caches,
  fetch,
  origin,
}: {
  caches: CacheStorage;
  fetch: Fetch;
  origin: string;
}) {
  const key = (url: URL | string) => {
    const u = new URL(url, origin);
    u.hash = '';
    return u.href;
  };

  /** Asks for a page only to know or keep it, so it isn't counted as a view. */
  const ask = (url: URL | string) =>
    fetch(key(url), { headers: { [SAVE_HEADER]: '1' }, credentials: 'same-origin' });

  /** Keeps at most `max` entries, removing the oldest (cache keys come in insertion order). */
  const trim = async (cache: Cache, max: number) => {
    const keys = await cache.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(old);
  };

  /** Whether the server says this deck address is no longer shared; not when it can't be asked. */
  const isGone = async (path: string): Promise<boolean> => {
    try {
      const response = await ask(path);
      return pageVerdict(response) === 'drop';
    } catch {
      return false;
    }
  };

  /**
   * Removes the kept pages under `url`'s deck address. A deck opens by its id and by its short
   * link, and each kept page says which deck it is of, so its other addresses are looked at too: a
   * short link that was only changed says nothing about them, so the server is asked.
   */
  const dropDeck = async (url: URL) => {
    const deck = deckOf(url);
    if (!deck) return;
    const pages = await caches.open(CACHES.pages);
    const kept = await Promise.all(
      (await pages.keys()).map(async (request) => ({
        request,
        address: deckOf(new URL(request.url)) ?? '',
        // The deck's address by its id, or none on a page kept before they said it.
        byId: ((id) => id && `/d/${id}`)((await pages.match(request))?.headers.get(DECK_HEADER)),
      })),
    );
    // `deck` may be the address by id, with pages kept only under the short link.
    const same = new Set([
      deck,
      ...kept.flatMap((k) => (k.address === deck && k.byId ? k.byId : [])),
    ]);
    const gone = new Map([[deck, true]]);
    for (const { request, address, byId } of kept) {
      if (address !== deck && !(byId && same.has(byId))) continue;
      if (!gone.has(address)) gone.set(address, await isGone(address));
      if (gone.get(address)) await pages.delete(request);
    }
  };

  /** A page: the server first; its answer keeps or removes the copy; the copy only offline. */
  const page = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const pages = await caches.open(CACHES.pages);
    let response: Response;
    try {
      response = await fetch(request);
    } catch {
      return (await pages.match(key(url))) ?? Response.error();
    }
    const verdict = pageVerdict(response);
    if (verdict === 'keep') {
      await pages.delete(key(url));
      await pages.put(key(url), response.clone());
      await trim(pages, MAX_PAGES);
    } else if (verdict === 'drop') {
      await dropDeck(url);
    } else if (verdict === 'forget') {
      await pages.delete(key(url));
    } else {
      const kept = await pages.match(key(url));
      if (kept) return kept;
    }
    return response;
  };

  /** A script, font, icon or photograph: the kept copy first, else the network. */
  const file = async (request: Request, kind: 'file' | 'media'): Promise<Response> => {
    const cache = await caches.open(kind === 'file' ? CACHES.files : CACHES.media);
    const kept = await cache.match(request.url);
    if (kept) return kept;
    try {
      return await fetch(request);
    } catch (error) {
      // Offline, another stored width of the same photograph is better than none.
      const other =
        kind === 'media' ? await cache.match(request.url, { ignoreSearch: true }) : null;
      if (other) return other;
      throw error;
    }
  };

  return {
    /** The answer for a request, or null to leave it to the network. */
    respond(request: Request): Promise<Response> | null {
      const kind = requestKind(new URL(request.url), origin, request.method);
      if (kind === 'page') return request.mode === 'navigate' ? page(request) : null;
      if (kind === 'file' || kind === 'media') return file(request, kind);
      return null;
    },

    /**
     * Keeps a page the visitor has open and the files it lists, when the server lets it. A page
     * that came through this worker was judged then (`controlled`); one opened before the worker
     * ran is asked for again.
     */
    async save(pageUrl: string, urls: readonly string[], controlled: boolean): Promise<boolean> {
      const url = new URL(pageUrl, origin);
      if (url.origin !== origin || requestKind(url, origin, 'GET') !== 'page') return false;
      const pages = await caches.open(CACHES.pages);
      if (!controlled) {
        let response: Response;
        try {
          response = await ask(url);
        } catch {
          return false;
        }
        const verdict = pageVerdict(response);
        if (verdict === 'drop') await dropDeck(url);
        if (verdict === 'forget') await pages.delete(key(url));
        if (verdict !== 'keep') return false;
        await pages.delete(key(url));
        await pages.put(key(url), response);
        await trim(pages, MAX_PAGES);
      } else if (!(await pages.match(key(url)))) {
        return false;
      }
      for (const raw of new Set(urls)) {
        const file = new URL(raw, origin);
        const kind = requestKind(file, origin, 'GET');
        if (kind !== 'file' && kind !== 'media') continue;
        const cache = await caches.open(kind === 'file' ? CACHES.files : CACHES.media);
        if (await cache.match(file.href)) continue;
        try {
          const response = await fetch(file.href, { credentials: 'same-origin' });
          if (response.ok) await cache.put(file.href, response);
        } catch {
          // Offline again: the next visit tries the rest.
        }
      }
      await trim(await caches.open(CACHES.media), MAX_MEDIA);
      return true;
    },

    /** Removes the caches of earlier versions of the worker. */
    async cleanup(): Promise<void> {
      const current = new Set<string>(Object.values(CACHES));
      for (const name of await caches.keys()) {
        if (name.startsWith('daymark-') && !current.has(name)) await caches.delete(name);
      }
    },
  };
}

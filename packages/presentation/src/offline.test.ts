// Tests for the offline service worker's rules.
import { describe, expect, it } from 'vitest';

import {
  CACHES,
  DECK_HEADER,
  KEEP_HEADER,
  MAX_MEDIA,
  MOMENT_GONE,
  SAVE_HEADER,
  deckOf,
  offlineWorker,
  pageVerdict,
  pickSource,
  requestKind,
} from './offline';

const ORIGIN = 'https://daymark.example';

/** An in-memory CacheStorage with the parts the worker uses. */
function memoryCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const urlOf = (r: RequestInfo | URL) =>
    typeof r === 'string' ? r : r instanceof URL ? r.href : r.url;
  const open = (name: string): Cache => {
    let store = stores.get(name);
    if (!store) stores.set(name, (store = new Map()));
    const entries = store;
    const cache = {
      match: (r: RequestInfo | URL, options?: CacheQueryOptions) => {
        const url = urlOf(r);
        if (!options?.ignoreSearch) return Promise.resolve(entries.get(url)?.clone());
        const path = url.split('?')[0];
        for (const [k, v] of entries)
          if (k.split('?')[0] === path) return Promise.resolve(v.clone());
        return Promise.resolve(undefined);
      },
      put: (r: RequestInfo | URL, response: Response) => {
        entries.set(urlOf(r), response);
        return Promise.resolve();
      },
      delete: (r: RequestInfo | URL) => Promise.resolve(entries.delete(urlOf(r))),
      keys: () => Promise.resolve([...entries.keys()].map((u) => new Request(u))),
    };
    return cache as unknown as Cache;
  };
  const caches = {
    open: (name: string) => Promise.resolve(open(name)),
    keys: () => Promise.resolve([...stores.keys()]),
    delete: (name: string) => Promise.resolve(stores.delete(name)),
  } as unknown as CacheStorage;
  const urls = (name: string) => [...(stores.get(name)?.keys() ?? [])];
  return { caches, urls, stores };
}

/** A fake server: each address answers what `routes` says now, or fails while offline. */
function fakeNetwork() {
  const routes = new Map<string, () => Response>();
  const seen: { url: string; headers: Headers }[] = [];
  let online = true;
  const fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    seen.push({ url, headers: new Headers(init?.headers ?? (input as Request).headers) });
    if (!online) return Promise.reject(new TypeError('offline'));
    const route = routes.get(url);
    const response = route ? route() : new Response('missing', { status: 404 });
    // Responses made here have type "default"; the browser's same-origin ones are "basic".
    Object.defineProperty(response, 'type', { value: 'basic' });
    return Promise.resolve(response);
  };
  return {
    fetch,
    routes,
    seen,
    setOnline: (on: boolean) => (online = on),
  };
}

const deckPage = (body: string) => () =>
  new Response(body, { headers: { 'content-type': 'text/html', [KEEP_HEADER]: 'keep' } });
const gatePage = () => new Response('gate', { headers: { 'content-type': 'text/html' } });
const missing = () => new Response('not here', { status: 404 });
/** A page opened in the browser; Node's Request can't be made in navigate mode. */
const navigate = (path: string) => {
  const request = new Request(`${ORIGIN}${path}`);
  Object.defineProperty(request, 'mode', { value: 'navigate' });
  return request;
};

function setup() {
  const store = memoryCaches();
  const net = fakeNetwork();
  const worker = offlineWorker({ caches: store.caches, fetch: net.fetch, origin: ORIGIN });
  return { ...store, net, worker };
}

describe('requestKind', () => {
  const kind = (path: string, method = 'GET', origin = ORIGIN) =>
    requestKind(new URL(path, origin), ORIGIN, method);

  it('controls deck and moment pages, their files and photographs', () => {
    expect(kind('/d/summer')).toBe('page');
    expect(kind('/d/summer/0b6a1f2e-1c2d-4e5f-8a9b-0c1d2e3f4a5b')).toBe('page');
    expect(kind('/d/summer?alone')).toBe('page');
    expect(kind('/assets/deck-ABC12345.js')).toBe('file');
    expect(kind('/fonts/jost-latin-400-normal.woff2')).toBe('file');
    expect(kind('/icon-192.png')).toBe('file');
    expect(kind('/media/uploads/u1/abc.webp?w=1280')).toBe('media');
  });

  it('leaves videos to the network, so their posters stand in offline (M27)', () => {
    expect(kind('/media/uploads/u1/abc?f=mp4&w=960')).toBeNull();
    expect(kind('/media/uploads/u1/abc?f=webm&w=1920')).toBeNull();
  });

  it('leaves the app, the API, posts, cards, calendars and other hosts alone', () => {
    expect(kind('/app')).toBeNull();
    expect(kind('/app/decks/1')).toBeNull();
    expect(kind('/api/decks')).toBeNull();
    expect(kind('/api/me')).toBeNull();
    expect(kind('/d/summer', 'POST')).toBeNull();
    expect(kind('/d/summer/card.jpg')).toBeNull();
    expect(kind('/d/summer/calendar.ics')).toBeNull();
    expect(kind('/d/summer/calendar/abc.ics')).toBeNull();
    expect(kind('/d/summer/manifest.webmanifest')).toBeNull();
    expect(kind('/d/summer/icon-192.png')).toBeNull();
    expect(kind('/manifest.webmanifest')).toBeNull();
    expect(kind('/')).toBeNull();
    expect(kind('/media/x.webp', 'GET', 'https://elsewhere.example')).toBeNull();
  });

  it('knows which deck a page belongs to', () => {
    expect(deckOf(new URL('/d/summer/abc?alone', ORIGIN))).toBe('/d/summer');
    expect(deckOf(new URL('/app', ORIGIN))).toBeNull();
  });
});

describe('pageVerdict', () => {
  const basic = (r: Response) => {
    Object.defineProperty(r, 'type', { value: 'basic' });
    return r;
  };
  it('keeps only pages the server marks', () => {
    expect(pageVerdict(basic(deckPage('x')()))).toBe('keep');
    expect(pageVerdict(basic(gatePage()))).toBe('drop');
    expect(pageVerdict(basic(missing()))).toBe('drop');
    expect(pageVerdict(basic(new Response('', { status: 429 })))).toBe('drop');
    expect(pageVerdict(basic(new Response('', { status: 503 })))).toBe('fallback');
  });
});

describe('pickSource', () => {
  const srcset = '/media/a.webp?w=640 640w, /media/a.webp?w=1280 1280w, /media/a.webp?w=2048 2048w';
  it('picks the smallest size that covers the screen, else the largest', () => {
    expect(pickSource(srcset, 390)).toBe('/media/a.webp?w=640');
    expect(pickSource(srcset, 1170)).toBe('/media/a.webp?w=1280');
    expect(pickSource(srcset, 5000)).toBe('/media/a.webp?w=2048');
    expect(pickSource('', 100)).toBeNull();
  });
});

describe('offlineWorker', () => {
  it('keeps a shared deck and opens it offline', async () => {
    const { worker, net, urls } = setup();
    net.routes.set(`${ORIGIN}/d/summer`, deckPage('the deck'));
    const online = await worker.respond(navigate('/d/summer'));
    expect(await online?.text()).toBe('the deck');
    expect(urls(CACHES.pages)).toEqual([`${ORIGIN}/d/summer`]);

    net.setOnline(false);
    const offline = await worker.respond(navigate('/d/summer'));
    expect(await offline?.text()).toBe('the deck');
  });

  it('always asks the server first while online', async () => {
    const { worker, net } = setup();
    net.routes.set(`${ORIGIN}/d/summer`, deckPage('old'));
    await worker.respond(navigate('/d/summer'));
    net.routes.set(`${ORIGIN}/d/summer`, deckPage('new'));
    expect(await (await worker.respond(navigate('/d/summer')))?.text()).toBe('new');
  });

  it.each([
    ['made private or disabled', missing],
    ['given a password', gatePage],
  ])('never shows a kept deck that was since %s', async (_, answer) => {
    const { worker, net, urls } = setup();
    net.routes.set(`${ORIGIN}/d/summer`, deckPage('the deck'));
    net.routes.set(`${ORIGIN}/d/summer/m1`, deckPage('one moment'));
    net.routes.set(`${ORIGIN}/d/other`, deckPage('another deck'));
    await worker.respond(navigate('/d/summer'));
    await worker.respond(navigate('/d/summer/m1'));
    await worker.respond(navigate('/d/other'));

    net.routes.set(`${ORIGIN}/d/summer`, answer);
    const response = await worker.respond(navigate('/d/summer'));
    expect(await response?.text()).toBe(await answer().text());
    // Every kept page of that deck is gone, its moments too; other decks stay.
    expect(urls(CACHES.pages)).toEqual([`${ORIGIN}/d/other`]);

    net.setOnline(false);
    const offline = await worker.respond(navigate('/d/summer/m1'));
    expect(offline?.type).toBe('error');
  });

  it('forgets only a mistyped moment’s address, and keeps the deck (M19)', async () => {
    const { worker, net, urls } = setup();
    const noMoment = () =>
      new Response('no such moment', { status: 404, headers: { [KEEP_HEADER]: MOMENT_GONE } });
    const answer = noMoment();
    Object.defineProperty(answer, 'type', { value: 'basic' });
    expect(pageVerdict(answer)).toBe('forget');
    net.routes.set(`${ORIGIN}/d/summer`, deckPage('the deck'));
    net.routes.set(`${ORIGIN}/d/summer/m1`, deckPage('one moment'));
    await worker.respond(navigate('/d/summer'));
    await worker.respond(navigate('/d/summer/m1'));

    net.routes.set(`${ORIGIN}/d/summer/m1`, noMoment);
    net.routes.set(`${ORIGIN}/d/summer/typo`, noMoment);
    expect((await worker.respond(navigate('/d/summer/typo')))?.status).toBe(404);
    expect((await worker.respond(navigate('/d/summer/m1')))?.status).toBe(404);
    expect(urls(CACHES.pages)).toEqual([`${ORIGIN}/d/summer`]);
  });

  it('falls back to the kept copy when the server errs, and keeps it', async () => {
    const { worker, net, urls } = setup();
    net.routes.set(`${ORIGIN}/d/summer`, deckPage('the deck'));
    await worker.respond(navigate('/d/summer'));
    net.routes.set(`${ORIGIN}/d/summer`, () => new Response('down', { status: 503 }));
    expect(await (await worker.respond(navigate('/d/summer')))?.text()).toBe('the deck');
    expect(urls(CACHES.pages)).toHaveLength(1);
  });

  it('never keeps a page the server doesn’t mark', async () => {
    const { worker, net, urls } = setup();
    net.routes.set(`${ORIGIN}/d/locked`, gatePage);
    await worker.respond(navigate('/d/locked'));
    net.setOnline(false);
    expect((await worker.respond(navigate('/d/locked')))?.type).toBe('error');
    expect(urls(CACHES.pages)).toEqual([]);
  });

  it('leaves the API, the app and posts to the network', () => {
    const { worker } = setup();
    expect(worker.respond(new Request(`${ORIGIN}/api/decks`))).toBeNull();
    expect(worker.respond(navigate('/app/decks/1'))).toBeNull();
    expect(worker.respond(new Request(`${ORIGIN}/d/locked`, { method: 'POST' }))).toBeNull();
    // A page fetched by script, not opened, isn't touched either.
    expect(worker.respond(new Request(`${ORIGIN}/d/summer`))).toBeNull();
  });

  it('keeps a first visit’s page and files when the page asks, without counting a view', async () => {
    const { worker, net, urls } = setup();
    net.routes.set(`${ORIGIN}/d/summer`, deckPage('the deck'));
    net.routes.set(`${ORIGIN}/assets/deck-ABC12345.js`, () => new Response('js'));
    net.routes.set(`${ORIGIN}/fonts/fonts.css`, () => new Response('css'));
    net.routes.set(`${ORIGIN}/media/uploads/u/a.webp?w=640`, () => new Response('photo'));
    const kept = await worker.save(
      `${ORIGIN}/d/summer`,
      [
        `${ORIGIN}/assets/deck-ABC12345.js`,
        `${ORIGIN}/fonts/fonts.css`,
        `${ORIGIN}/media/uploads/u/a.webp?w=640`,
        `${ORIGIN}/api/me`,
        'https://elsewhere.example/photo.jpg',
      ],
      false,
    );
    expect(kept).toBe(true);
    expect(net.seen[0]?.headers.get(SAVE_HEADER)).toBe('1');
    expect(urls(CACHES.pages)).toEqual([`${ORIGIN}/d/summer`]);
    expect(urls(CACHES.files)).toEqual([
      `${ORIGIN}/assets/deck-ABC12345.js`,
      `${ORIGIN}/fonts/fonts.css`,
    ]);
    expect(urls(CACHES.media)).toEqual([`${ORIGIN}/media/uploads/u/a.webp?w=640`]);

    // Offline, every part of the deck answers from the cache, a photograph in any stored width.
    net.setOnline(false);
    expect(await (await worker.respond(navigate('/d/summer')))?.text()).toBe('the deck');
    const script = worker.respond(new Request(`${ORIGIN}/assets/deck-ABC12345.js`));
    expect(await (await script)?.text()).toBe('js');
    const wider = worker.respond(new Request(`${ORIGIN}/media/uploads/u/a.webp?w=1280`));
    expect(await (await wider)?.text()).toBe('photo');
  });

  it('keeps nothing for a page that may not be kept', async () => {
    const { worker, net, urls } = setup();
    net.routes.set(`${ORIGIN}/d/locked`, gatePage);
    net.routes.set(`${ORIGIN}/media/x.webp`, () => new Response('photo'));
    expect(await worker.save(`${ORIGIN}/d/locked`, [`${ORIGIN}/media/x.webp`], false)).toBe(false);
    expect(urls(CACHES.media)).toEqual([]);
    // A controlled page that wasn't kept on its way in isn't asked for again.
    expect(await worker.save(`${ORIGIN}/d/private`, [`${ORIGIN}/media/x.webp`], true)).toBe(false);
    expect(net.seen.map((s) => s.url)).toEqual([`${ORIGIN}/d/locked`]);
    expect(await worker.save(`${ORIGIN}/app`, [], false)).toBe(false);
  });

  it('keeps at most MAX_MEDIA photographs, dropping the oldest', async () => {
    const { worker, net, urls } = setup();
    net.routes.set(`${ORIGIN}/d/summer`, deckPage('the deck'));
    const photos = Array.from(
      { length: MAX_MEDIA + 5 },
      (_, i) => `${ORIGIN}/media/p${String(i)}.webp`,
    );
    for (const p of photos) net.routes.set(p, () => new Response('photo'));
    await worker.save(`${ORIGIN}/d/summer`, photos, false);
    const kept = urls(CACHES.media);
    expect(kept).toHaveLength(MAX_MEDIA);
    expect(kept[0]).toBe(photos[5]);
  });

  it('removes caches of earlier versions', async () => {
    const { worker, caches, stores } = setup();
    await caches.open('daymark-pages-v0');
    await caches.open('someone-else');
    await caches.open(CACHES.pages);
    await worker.cleanup();
    expect([...stores.keys()]).toEqual(['someone-else', CACHES.pages]);
  });
});

describe('a deck kept by its id and by its short link', () => {
  const page = (body: string) => () =>
    new Response(body, {
      headers: { [KEEP_HEADER]: 'keep', [DECK_HEADER]: 'd1' },
    });

  it('goes from both when either says it is no longer shared', async () => {
    const { worker, net, urls } = setup();
    net.routes.set(`${ORIGIN}/d/d1`, page('by id'));
    net.routes.set(`${ORIGIN}/d/lisbon`, page('by link'));
    net.routes.set(`${ORIGIN}/d/lisbon/m1`, page('a moment'));
    net.routes.set(`${ORIGIN}/d/other`, deckPage('another deck'));
    for (const path of ['/d/d1', '/d/lisbon', '/d/lisbon/m1', '/d/other']) {
      await worker.respond(navigate(path));
    }
    expect(urls(CACHES.pages)).toHaveLength(4);
    net.routes.set(`${ORIGIN}/d/lisbon`, missing);
    // The short link is gone, so the worker asks the deck's other address whether it still opens.
    net.routes.set(`${ORIGIN}/d/d1`, missing);
    await worker.respond(navigate('/d/lisbon'));
    expect(urls(CACHES.pages)).toEqual([`${ORIGIN}/d/other`]);
    // Asked only to know, so it isn't counted as a view.
    expect(net.seen.at(-1)?.headers.get(SAVE_HEADER)).toBe('1');
  });

  it('goes from the short link too when its id says so', async () => {
    const { worker, net, urls } = setup();
    net.routes.set(`${ORIGIN}/d/lisbon`, page('by link'));
    await worker.respond(navigate('/d/lisbon'));
    net.routes.set(`${ORIGIN}/d/lisbon`, missing);
    await worker.respond(navigate('/d/d1'));
    expect(urls(CACHES.pages)).toEqual([]);
  });

  it('stays under a new short link when the old one is opened', async () => {
    const { worker, net, urls } = setup();
    net.routes.set(`${ORIGIN}/d/lisbon`, page('by its old link'));
    await worker.respond(navigate('/d/lisbon'));
    net.routes.set(`${ORIGIN}/d/lisbon`, missing);
    net.routes.set(`${ORIGIN}/d/porto`, page('by its new link'));
    net.routes.set(`${ORIGIN}/d/porto/m1`, page('a moment'));
    await worker.respond(navigate('/d/porto'));
    await worker.respond(navigate('/d/porto/m1'));
    await worker.respond(navigate('/d/lisbon'));
    expect(urls(CACHES.pages)).toEqual([`${ORIGIN}/d/porto`, `${ORIGIN}/d/porto/m1`]);
  });
});

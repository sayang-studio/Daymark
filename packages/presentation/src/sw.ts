// The service worker public decks register at /deck-sw.js with the scope /d/ (M19). Its rules
// live in offline.ts.
import { offlineWorker } from './offline';

// The DOM library this package compiles against has no worker types; these are the parts used.
type ExtendableEvent = Event & { waitUntil(promise: Promise<unknown>): void };
type FetchEvent = ExtendableEvent & {
  request: Request;
  respondWith(response: Promise<Response>): void;
};
type MessageEvent = ExtendableEvent & { data: unknown };
type WorkerScope = {
  location: Location;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  addEventListener(type: 'install' | 'activate', listener: (event: ExtendableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
};

const scope = self as unknown as WorkerScope;
const worker = offlineWorker({
  caches,
  fetch: (input, init) => fetch(input, init),
  origin: scope.location.origin,
});

scope.addEventListener('install', (event) => event.waitUntil(scope.skipWaiting()));
scope.addEventListener('activate', (event) =>
  event.waitUntil(worker.cleanup().then(() => scope.clients.claim())),
);
scope.addEventListener('fetch', (event) => {
  const answer = worker.respond(event.request);
  if (answer) event.respondWith(answer);
});
scope.addEventListener('message', (event) => {
  const data = event.data as {
    type?: unknown;
    page?: unknown;
    urls?: unknown;
    controlled?: unknown;
  };
  if (data.type !== 'save' || typeof data.page !== 'string' || !Array.isArray(data.urls)) return;
  const urls = data.urls.filter((u): u is string => typeof u === 'string').slice(0, 500);
  event.waitUntil(worker.save(data.page, urls, data.controlled === true));
});

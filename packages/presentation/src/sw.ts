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
type PushEvent = ExtendableEvent & { data: { json(): unknown } | null };
type NotificationEvent = ExtendableEvent & {
  action: string;
  notification: Notification & { data: unknown };
};
type WindowClient = { url: string; focus(): Promise<unknown> };
type WorkerScope = {
  location: Location;
  skipWaiting(): Promise<void>;
  clients: {
    claim(): Promise<void>;
    matchAll(options: { type: 'window' }): Promise<WindowClient[]>;
    openWindow(url: string): Promise<unknown>;
  };
  registration: {
    showNotification(
      title: string,
      options: NotificationOptions & { data?: unknown },
    ): Promise<void>;
  };
  addEventListener(type: 'install' | 'activate', listener: (event: ExtendableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  addEventListener(type: 'push', listener: (event: PushEvent) => void): void;
  addEventListener(type: 'notificationclick', listener: (event: NotificationEvent) => void): void;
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

// Reminders (M24): the server sends `{ title, body, url, stop, tag }`, encrypted for this browser.
// Only Daymark's own addresses are opened from a notification.
const sameOrigin = (url: unknown): string | null => {
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url, scope.location.origin);
    return parsed.origin === scope.location.origin ? parsed.href : null;
  } catch {
    return null;
  }
};

scope.addEventListener('push', (event) => {
  let data: { title?: unknown; body?: unknown; url?: unknown; stop?: unknown; tag?: unknown } = {};
  try {
    data = (event.data?.json() ?? {}) as typeof data;
  } catch {
    // Not one of ours; still show something, as browsers require for every push.
  }
  const title = typeof data.title === 'string' ? data.title : 'A reminder from Daymark';
  event.waitUntil(
    scope.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : '',
      tag: typeof data.tag === 'string' ? data.tag : undefined,
      icon: '/icon-192.png',
      data: { url: sameOrigin(data.url), stop: sameOrigin(data.stop) },
      actions: sameOrigin(data.stop) ? [{ action: 'stop', title: 'Stop these reminders' }] : [],
    } as NotificationOptions),
  );
});

scope.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification.data ?? {}) as { url?: string | null; stop?: string | null };
  const url = (event.action === 'stop' ? data.stop : data.url) ?? scope.location.origin;
  event.waitUntil(
    scope.clients.matchAll({ type: 'window' }).then((open) => {
      const same = open.find((c) => c.url === url);
      return same ? same.focus() : scope.clients.openWindow(url);
    }),
  );
});

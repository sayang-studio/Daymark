// This browser's notifications for a member's reminders (M24). The management app borrows the
// public decks' service worker (`/deck-sw.js`, scope `/d/`): it shows the notifications, and one
// subscription serves the decks visitors subscribe to here as well.
const SW_PATH = '/deck-sw.js';
const SW_SCOPE = '/d/';

export function canNotify(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** The worker once it runs; `ready` never settles here, as /app is outside its scope. */
async function activeRegistration(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register(SW_PATH, { scope: SW_SCOPE });
  if (registration.active) return registration;
  const worker = registration.installing ?? registration.waiting;
  await new Promise<void>((resolve) => {
    if (!worker) return resolve();
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated') resolve();
    });
  });
  return registration;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Asks for permission and subscribes this browser; throws a sentence to show when it can't. */
export async function subscribeThisDevice(publicKey: string): Promise<PushSubscriptionJSON> {
  if (!canNotify()) throw new Error('This browser can’t show notifications.');
  if ((await Notification.requestPermission()) !== 'granted') {
    throw new Error('Notifications are off for this site. Allow them in your browser’s settings.');
  }
  const registration = await activeRegistration();
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }));
  return subscription.toJSON();
}

/** This browser's push address, when it has subscribed. */
export async function thisDeviceEndpoint(): Promise<string | null> {
  // No permission, no subscription: and asking the worker then crashed headless WebKit.
  if (!canNotify() || Notification.permission !== 'granted') return null;
  const registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  const subscription = await registration?.pushManager.getSubscription();
  return subscription?.endpoint ?? null;
}

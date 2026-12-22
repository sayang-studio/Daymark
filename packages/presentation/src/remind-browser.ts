// The bell's sheet in the browser (M24): subscribes this device to web push through the deck
// service worker, or asks for mail, and keeps what it needs to stop again in localStorage.
import { SW_PATH, SW_SCOPE } from './names';

const STORE = 'daymark.reminders';

type Kept = { link: string; by: 'push' };

function kept(key: string): Kept[] {
  try {
    const raw = JSON.parse(localStorage.getItem(`${STORE}.${key}`) ?? '[]') as unknown;
    return Array.isArray(raw)
      ? raw.filter((k): k is Kept => typeof (k as Kept | null)?.link === 'string')
      : [];
  } catch {
    return [];
  }
}

function keep(key: string, list: Kept[]): void {
  try {
    if (list.length === 0) localStorage.removeItem(`${STORE}.${key}`);
    else localStorage.setItem(`${STORE}.${key}`, JSON.stringify(list));
  } catch {
    // Private browsing may refuse; the reminders still come, with their own stop link.
  }
}

/** An error in Daymark's own words, for people to read; a browser's own are for developers. */
class Told extends Error {}

/** What to say about a failure: our words, never the browser's (“User denied push permission”). */
export function failureWords(error: unknown, otherwise: string): string {
  if (error instanceof Told) return error.message;
  if (error instanceof Error && error.name === 'NotAllowedError') return NOTIFICATIONS_OFF;
  return otherwise;
}

const NOTIFICATIONS_OFF =
  'Notifications are off for this site. Allow them in your browser’s settings, or use email.';

/** The VAPID key as the bytes `pushManager.subscribe` wants. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Whether this browser can take notifications from a page here. */
export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** Enhances the bell and its sheet, if the page has them. */
export function setUpReminders(): void {
  const sheet = document.querySelector<HTMLDialogElement>('[data-remind-sheet]');
  const bell = document.querySelector<HTMLElement>('[data-remind]');
  const form = sheet?.querySelector<HTMLFormElement>('[data-remind-form]');
  if (!sheet || !bell || !form) return;
  const key = sheet.dataset.key ?? '';
  const action = sheet.dataset.action ?? '';
  const publicKey = sheet.dataset.publicKey ?? '';
  const status = sheet.querySelector<HTMLElement>('[data-remind-status]');
  const on = sheet.querySelector<HTMLElement>('[data-remind-on]');
  const dot = bell.querySelector<HTMLElement>('[data-remind-dot]');
  const pushButton = sheet.querySelector<HTMLButtonElement>('[data-remind-push]');
  const say = (text: string) => {
    if (status) status.textContent = text;
  };

  const show = () => {
    const subscribed = kept(key).length > 0;
    if (dot) dot.hidden = !subscribed;
    bell.setAttribute('aria-label', subscribed ? 'Reminders (on)' : 'Remind me');
    form.hidden = subscribed;
    if (on) on.hidden = !subscribed;
  };

  if (pushButton && !pushSupported()) {
    pushButton.hidden = true;
    const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
    const hint = sheet.querySelector<HTMLElement>('[data-remind-ios]');
    if (hint && ios) hint.hidden = false;
  }

  const active = () => {
    const moment = document.querySelector<HTMLElement>('.dm-moment.is-active');
    const index = moment?.dataset.index ?? '0';
    return sheet.querySelector<HTMLElement>(`[data-remind-for="${index}"]`);
  };

  bell.addEventListener('click', () => {
    const current = active();
    const headline = sheet.querySelector('[data-remind-headline]');
    if (headline && current) headline.textContent = current.textContent;
    say('');
    show();
    sheet.showModal();
  });

  const choice = () => {
    const data = new FormData(form);
    const offsets = data.getAll('offset').map(String);
    const moment = data.get('for') === 'deck' ? null : (active()?.dataset.id ?? null);
    return { offsets, moment };
  };

  const post = async (json: unknown) => {
    const res = await fetch(action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(json),
    });
    const answer = (await res.json().catch(() => ({}))) as { error?: string; link?: string };
    if (!res.ok) throw new Told(answer.error ?? 'Something went wrong. Try again.');
    return answer;
  };

  const busy = (value: boolean) => {
    for (const b of form.querySelectorAll('button')) b.disabled = value;
  };

  pushButton?.addEventListener('click', () => {
    const { offsets, moment } = choice();
    if (offsets.length === 0) return say('Choose when to be reminded.');
    busy(true);
    say('');
    void (async () => {
      try {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          throw new Told(NOTIFICATIONS_OFF);
        }
        const registration = await navigator.serviceWorker.register(SW_PATH, { scope: SW_SCOPE });
        await navigator.serviceWorker.ready;
        const subscription =
          (await registration.pushManager.getSubscription()) ??
          (await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: keyBytes(publicKey),
          }));
        const answer = await post({
          by: 'push',
          subscription: subscription.toJSON(),
          offsets,
          moment,
        });
        if (answer.link) keep(key, [...kept(key), { link: answer.link, by: 'push' }]);
        show();
      } catch (error) {
        say(failureWords(error, 'Couldn’t turn on notifications. Try again.'));
      } finally {
        busy(false);
      }
    })();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const { offsets, moment } = choice();
    const email = String(new FormData(form).get('email') ?? '').trim();
    if (offsets.length === 0) return say('Choose when to be reminded.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return say('Write your email address.');
    busy(true);
    void post({ by: 'mail', email, offsets, moment })
      .then(() => {
        say('Check your inbox: open the link in the mail to start your reminders.');
        form.reset();
      })
      .catch((error: unknown) =>
        say(failureWords(error, 'Couldn’t send. Check your connection and try again.')),
      )
      .finally(() => busy(false));
  });

  sheet.querySelector('[data-remind-stop]')?.addEventListener('click', () => {
    const links = kept(key);
    void Promise.all(
      links.map((k) =>
        fetch('/api/public/reminders/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ link: k.link }),
        }),
      ),
    ).finally(() => {
      keep(key, []);
      show();
      say('Reminders stopped.');
    });
  });

  show();
}

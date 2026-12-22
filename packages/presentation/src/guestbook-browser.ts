// The guest book's sheet in the browser (M32): reads the guest book when the sheet opens, and lets
// people signed in react and greet. Everything people wrote is set as text, never as HTML.
import {
  GREETING_MAX,
  REACTIONS,
  REACTION_LABELS,
  type PublicGreeting,
  type PublicGuestBook,
  type PublicMomentBook,
  type Reaction,
} from '@daymark/core/guestbook';

const DATE = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

/** Enhances the guest book's button and sheet, if the page has them. */
export function setUpGuestBook(): void {
  const sheet = document.querySelector<HTMLDialogElement>('[data-guestbook-sheet]');
  const button = document.querySelector<HTMLElement>('[data-guestbook]');
  if (!sheet || !button) return;
  const source = sheet.dataset.source ?? '';
  const action = sheet.dataset.action ?? '';
  const $ = <T extends HTMLElement>(selector: string) => sheet.querySelector<T>(selector);
  const headline = $('[data-gb-headline]');
  const closed = $('[data-gb-closed]');
  const book = $('[data-gb-book]');
  const list = $<HTMLUListElement>('[data-gb-greetings]');
  const empty = $('[data-gb-empty]');
  const form = $<HTMLFormElement>('[data-gb-form]');
  const text = form?.querySelector<HTMLTextAreaElement>('textarea');
  const counter = $('[data-gb-count]');
  const signIn = $('[data-gb-signin]');
  const signInLink = $<HTMLAnchorElement>('[data-gb-signin-link]');
  const status = $('[data-gb-status]');
  const buttons = [...sheet.querySelectorAll<HTMLButtonElement>('[data-reaction]')];
  if (!book || !list || !form || !text) return;

  let data: PublicGuestBook | null = null;
  let moment = '';

  const say = (message: string) => {
    if (status) status.textContent = message;
  };

  /** The moment in view, and its headline. */
  const active = () => {
    const index = document.querySelector<HTMLElement>('.dm-moment.is-active')?.dataset.index;
    const row = sheet.querySelector<HTMLElement>(`[data-gb-for="${index ?? '0'}"]`);
    return { id: row?.dataset.id ?? '', headline: row?.textContent ?? '' };
  };

  const counted = () => {
    if (!counter || !data) return;
    const note = data.autoApprove ? '' : ' · the owner sees it first';
    counter.textContent = `${String(text.value.length)} / ${String(GREETING_MAX)}${note}`;
  };

  const greetingItem = (g: PublicGreeting): HTMLLIElement => {
    const li = document.createElement('li');
    li.className = 'dm-gb-greet';
    const who = document.createElement('span');
    who.className = 'dm-gb-who';
    who.textContent = g.mine ? 'You' : g.name;
    const words = document.createElement('p');
    words.className = 'dm-gb-text';
    words.textContent = g.text;
    const meta = document.createElement('div');
    meta.className = 'dm-gb-meta';
    if (g.mine && g.status !== 'approved') {
      const wait = document.createElement('span');
      wait.className = 'dm-gb-wait';
      wait.textContent = g.status === 'pending' ? 'Waiting for the owner' : 'Not shown';
      meta.append(wait);
    } else {
      const when = document.createElement('time');
      when.dateTime = g.at;
      when.textContent = DATE.format(new Date(g.at));
      meta.append(when);
    }
    if (g.mine) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'dm-gb-quiet';
      remove.textContent = 'Delete';
      remove.setAttribute('aria-label', 'Delete your greeting');
      remove.addEventListener('click', () => void removeGreeting(g.id));
      meta.append(remove);
    } else if (data?.canReport) {
      const report = document.createElement('a');
      report.className = 'dm-gb-quiet';
      report.href = data.reportBase + encodeURIComponent(g.id);
      report.textContent = 'Report';
      report.setAttribute('aria-label', `Report the greeting from ${g.name}`);
      meta.append(report);
    }
    li.append(who, words, meta);
    return li;
  };

  const show = () => {
    const current = active();
    moment = current.id;
    if (headline) headline.textContent = current.headline;
    const mine: PublicMomentBook | undefined = data?.moments[moment];
    book.hidden = !mine;
    if (closed) closed.hidden = !!mine || !data;
    if (!data || !mine) return;
    for (const b of buttons) {
      const r = b.dataset.reaction as Reaction;
      const n = mine.reactions[r];
      b.setAttribute('aria-pressed', String(mine.mine === r));
      b.setAttribute('aria-label', `${REACTION_LABELS[r]}, ${String(n)}`);
      b.disabled = !data.signedIn;
      const count = b.querySelector('[data-count]');
      if (count) count.textContent = String(n);
    }
    list.replaceChildren(...mine.greetings.map(greetingItem));
    if (empty) empty.hidden = mine.greetings.length > 0;
    form.hidden = !data.signedIn;
    if (signIn) signIn.hidden = data.signedIn;
    // Back to this moment afterwards, not to the deck's first.
    if (signInLink) signInLink.href = `${data.signIn}/${encodeURIComponent(moment)}`;
    counted();
  };

  const load = async () => {
    const res = await fetch(source, { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw new Error('The guest book isn’t open.');
    data = (await res.json()) as PublicGuestBook;
    show();
  };

  /** Sends a write; answers the server's message when it refuses. */
  const send = async (method: string, path: string, json?: unknown) => {
    const res = await fetch(`${action}/${path}`, {
      method,
      credentials: 'same-origin',
      headers: json === undefined ? {} : { 'Content-Type': 'application/json' },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
    if (!res.ok) {
      const answer = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(answer.error ?? 'Something went wrong. Try again.');
    }
  };

  const failed = (error: unknown) =>
    say(error instanceof Error ? error.message : 'Something went wrong. Try again.');

  async function removeGreeting(id: string) {
    try {
      await send('DELETE', `greetings/${encodeURIComponent(id)}`);
      say('Greeting deleted.');
      await load();
    } catch (error) {
      failed(error);
    }
  }

  button.addEventListener('click', () => {
    say('');
    show();
    sheet.showModal();
    load().catch(failed);
  });

  for (const b of buttons) {
    b.addEventListener('click', () => {
      const r = b.dataset.reaction as Reaction;
      const book = data?.moments[moment];
      if (!book || !REACTIONS.includes(r)) return;
      const taking = book.mine === r;
      const path = `${encodeURIComponent(moment)}/reaction`;
      for (const x of buttons) x.disabled = true;
      say('');
      (taking ? send('DELETE', path) : send('PUT', path, { reaction: r }))
        .then(load)
        .catch((error: unknown) => {
          failed(error);
          show();
        });
    });
  }

  text.addEventListener('input', counted);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const words = text.value.trim();
    if (!words) return say('Write a greeting first.');
    const send_ = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (send_) send_.disabled = true;
    say('');
    send('POST', `${encodeURIComponent(moment)}/greetings`, { text: words })
      .then(async () => {
        text.value = '';
        say(
          data?.autoApprove
            ? 'Thank you for your greeting.'
            : 'Thank you. The owner sees it first.',
        );
        await load();
      })
      .catch(failed)
      .finally(() => {
        if (send_) send_.disabled = false;
      });
  });
}

/** Points “Add photos” at the moment in view, as the visitor moves through the deck. */
export function setUpGuestPhotoLink(): void {
  const link = document.querySelector<HTMLAnchorElement>('[data-guest-photos]');
  if (!link) return;
  const base = link.dataset.base ?? '';
  // Ids carry no spaces (they are UUIDs), so a space-separated list keeps the empty places.
  const ids = (link.dataset.ids ?? '').split(' ');
  const update = () => {
    const index = Number(
      document.querySelector<HTMLElement>('.dm-moment.is-active')?.dataset.index ?? '0',
    );
    const id = ids[index] ?? '';
    link.hidden = !id;
    if (id) link.href = base + id;
  };
  const observer = new MutationObserver(update);
  for (const moment of document.querySelectorAll('.dm-moment')) {
    observer.observe(moment, { attributes: true, attributeFilter: ['class'] });
  }
  update();
}

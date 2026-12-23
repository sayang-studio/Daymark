// Tests for the page a visitor signs in from, kept while a provider or a mailed link has them.
import { describe, expect, it } from 'vitest';

import { askedToSignIn, rememberPage, takePage } from './come-back';

const NOW = 1_800_000_000_000;

function memory() {
  const kept = new Map<string, string>();
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
}

describe('the page someone signs in from', () => {
  it('is opened again where a provider or a mailed link comes back to, once', () => {
    for (const page of [
      '/guestbook/mira-7',
      '/guestbook/mira-7/m1',
      '/report/mira-7',
      '/guest-photos/mira-7/m1',
    ]) {
      for (const landing of ['/', '/start', '/sign-in']) {
        const store = memory();
        rememberPage(page, NOW, store);
        expect(takePage(landing, NOW + 60_000, store), page).toBe(page);
        expect(takePage(landing, NOW + 60_000, store)).toBeNull();
      }
    }
  });

  it('is only a page visitors are asked to sign in on', () => {
    const store = memory();
    for (const page of [
      '/',
      '/decks/d1',
      '/settings/people',
      '//evil.example',
      '/guestbook/a/b/c',
    ]) {
      rememberPage(page, NOW, store);
      expect(takePage('/', NOW, store), page).toBeNull();
    }
    store.setItem('daymark.come-back', JSON.stringify({ page: 'https://evil.example', at: NOW }));
    expect(takePage('/', NOW, store)).toBeNull();
    store.setItem('daymark.come-back', 'not json');
    expect(takePage('/', NOW, store)).toBeNull();
  });

  it('is forgotten when someone starts signing in from anywhere else', () => {
    for (const page of ['/', '/connect', '/decks/d1']) {
      const store = memory();
      rememberPage('/guestbook/mira-7/m1', NOW, store);
      askedToSignIn(page, store);
      expect(takePage('/', NOW + 1, store), page).toBeNull();
    }
    // The sign-in page is on the way: a wrong turn at the provider, or the code step.
    for (const page of ['/sign-in', '/guestbook/mira-7/m1']) {
      const store = memory();
      rememberPage('/guestbook/mira-7/m1', NOW, store);
      askedToSignIn(page, store);
      expect(takePage('/', NOW + 1, store), page).toBe('/guestbook/mira-7/m1');
    }
  });

  it('runs out after a quarter of an hour, and when someone went on elsewhere', () => {
    const store = memory();
    rememberPage('/report/mira-7', NOW, store);
    expect(takePage('/', NOW + 15 * 60_000, store)).toBeNull();
    rememberPage('/report/mira-7', NOW, store);
    expect(takePage('/decks/d1', NOW + 1, store)).toBeNull();
    expect(takePage('/', NOW + 2, store)).toBeNull();
    expect(takePage('/', NOW, null)).toBeNull();
  });
});

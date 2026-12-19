// Tests for the request the Android app sends with its sign-in, and how it is remembered.
import { describe, expect, it } from 'vitest';

import { connectUrl, forgetConnect, pendingConnect, readConnect } from './connect';

const challenge = 'a'.repeat(43);
const state = 'b'.repeat(22);
const search = `?challenge=${challenge}&state=${state}`;
const NOW = 1_800_000_000_000;

function memory() {
  const kept = new Map<string, string>();
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
}

describe('the app’s sign-in request', () => {
  it('takes only a challenge and a state of the right shape', () => {
    expect(readConnect(search)).toEqual({ challenge, state });
    expect(readConnect(`?challenge=short&state=${state}`)).toBeNull();
    expect(readConnect(`?challenge=${challenge}&state=<script>`)).toBeNull();
    expect(readConnect('')).toBeNull();
  });

  it('leads back to the app’s own scheme only', () => {
    expect(connectUrl('a b', state)).toBe(`daymark://auth?code=a%20b&state=${state}`);
  });

  it('is found again on the pages a provider or a mailed link comes back to', () => {
    const store = memory();
    expect(pendingConnect('/', '', NOW, false, store)).toBeNull();
    expect(pendingConnect('/connect', search, NOW, false, store)).toEqual({ challenge, state });
    expect(pendingConnect('/', '', NOW + 60_000, false, store)).toEqual({ challenge, state });
    expect(pendingConnect('/start', '', NOW + 60_000, false, store)).toEqual({ challenge, state });
    expect(pendingConnect('/decks/d1', '', NOW + 60_000, false, store)).toBeNull();
  });

  it('runs out after a quarter of an hour, and once it is used', () => {
    const store = memory();
    pendingConnect('/connect', search, NOW, false, store);
    expect(pendingConnect('/', '', NOW + 15 * 60_000, false, store)).toBeNull();
    expect(pendingConnect('/', '', NOW + 1, false, store)).toBeNull();
    pendingConnect('/connect', search, NOW, false, store);
    forgetConnect(store);
    expect(pendingConnect('/', '', NOW + 1, false, store)).toBeNull();
  });

  it('is not kept for someone already signed in, who may just close the page', () => {
    const store = memory();
    pendingConnect('/connect', search, NOW, false, store);
    expect(pendingConnect('/connect', search, NOW, true, store)).toEqual({ challenge, state });
    expect(pendingConnect('/', '', NOW + 1, true, store)).toBeNull();
  });

  it('still works in the same page without storage', () => {
    expect(pendingConnect('/connect', search, NOW, false, null)).toEqual({ challenge, state });
    expect(pendingConnect('/', '', NOW, false, null)).toBeNull();
  });
});

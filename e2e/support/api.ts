// A thin client for Daymark's JSON API, for seeding what a test doesn't exercise in the UI.
import { expect, type APIRequestContext } from '@playwright/test';

import { OWNER } from './server';

export type Moment = {
  headline: string;
  localDateTime: string;
  timeZone?: string;
  eyebrow?: string;
  arrivalText?: string;
  theme?: Record<string, unknown>;
  route?: { from: string; via?: string; to: string };
  /** Covered for visitors until this local time in its zone (M25). */
  reveal?: { localDateTime: string; timeZone: string };
};

export type Deck = {
  id: string;
  name: string;
  slug: string | null;
  access: 'private' | 'link' | 'password';
  kioskSeconds?: number;
  events: { id: string; headline: string; repeat?: { every: string; startYear?: number } | null }[];
};

export type DeckSeed = {
  name: string;
  moments?: Moment[];
  access?: Deck['access'];
  password?: string;
  slug?: string;
  order?: 'chronological' | 'manual';
  theme?: Record<string, unknown>;
};

export class Api {
  constructor(
    private readonly request: APIRequestContext,
    private readonly origin: string,
  ) {}

  private async call<T>(method: string, path: string, data?: unknown): Promise<T> {
    const res = await this.request.fetch(path, {
      method,
      headers: { origin: this.origin },
      ...(data === undefined ? {} : { data }),
    });
    expect(res.ok(), `${method} ${path}: ${String(res.status())} ${await res.text()}`).toBe(true);
    const body = await res.text();
    return (body ? JSON.parse(body) : null) as T;
  }

  /** Signs in as the seeded owner; the session cookie lands in the page's context. */
  signIn() {
    return this.call('POST', '/api/auth/sign-in/email', {
      email: OWNER.email,
      password: OWNER.password,
      rememberMe: true,
    });
  }

  decks() {
    return this.call<Deck[]>('GET', '/api/decks');
  }

  deck(id: string) {
    return this.call<Deck>('GET', `/api/decks/${id}`);
  }

  settings() {
    return this.call<Record<string, unknown>>('GET', '/api/settings');
  }

  /** An admin's invitation for an address, as a member (M21). */
  invite(email: string | null, role: 'user' | 'admin' = 'user') {
    return this.call<{ link: string }>('POST', '/api/admin/invites', { email, role });
  }

  updateSettings(patch: Record<string, unknown>) {
    return this.call<Record<string, unknown>>('PATCH', '/api/settings', patch);
  }

  updateDeck(id: string, patch: Record<string, unknown>) {
    return this.call<Deck>('PATCH', `/api/decks/${id}`, patch);
  }

  updateEvent(deck: string, event: string, patch: Record<string, unknown>) {
    return this.call('PATCH', `/api/decks/${deck}/events/${event}`, patch);
  }

  /** Uploads a picture as the editor does; returns its image source. */
  async uploadImage(name: string, mimeType: string, buffer: Buffer): Promise<unknown> {
    const res = await this.request.post('/api/images', {
      headers: { origin: this.origin },
      multipart: { file: { name, mimeType, buffer } },
    });
    expect(res.ok(), await res.text()).toBe(true);
    return ((await res.json()) as { source: unknown }).source;
  }

  /** Makes a deck with its moments and access in one go. */
  async createDeck(seed: DeckSeed): Promise<Deck> {
    const deck = await this.call<Deck>('POST', '/api/decks', { name: seed.name });
    for (const moment of seed.moments ?? []) {
      await this.call('POST', `/api/decks/${deck.id}/events`, { timeZone: 'UTC', ...moment });
    }
    const patch = {
      ...(seed.access ? { access: seed.access } : {}),
      ...(seed.password ? { password: seed.password } : {}),
      ...(seed.slug ? { slug: seed.slug } : {}),
      ...(seed.order ? { order: seed.order } : {}),
      ...(seed.theme ? { theme: seed.theme } : {}),
    };
    if (Object.keys(patch).length > 0) {
      await this.call('PATCH', `/api/decks/${deck.id}`, patch);
    }
    return this.deck(deck.id);
  }
}

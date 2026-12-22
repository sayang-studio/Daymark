// cloudflare.config.ts, the Worker's settings for Cloudflare's `cf` CLI: what a mistake there would
// break live (the database's Durable Object, the management app's headers, the address).
import { afterEach, describe, expect, it } from 'vitest';

import config from '../cloudflare.config';

type Text = { type: 'text'; value: string };
const build = (mode?: string) =>
  (
    config as (ctx: { mode: string | undefined; isPreview: boolean }) => {
      worker: {
        assets: { runWorkerFirst: string[] };
        domains: string[];
        workersDev: boolean;
        env: Record<string, { type: string } | Text>;
        exports: Record<string, unknown>;
      };
    }
  )({ mode, isPreview: false }).worker;

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe('cloudflare.config.ts', () => {
  it('keeps the Durable Object that holds the database, as SQLite', () => {
    const worker = build();
    // A missing class, or a `deleted` state, would make Cloudflare drop every deck.
    expect(worker.exports).toEqual({ Daymark: { type: 'durable-object', storage: 'sqlite' } });
    expect(worker.env.DAYMARK).toEqual({
      type: 'durable-object',
      worker: 'daymark',
      exportName: 'Daymark',
    });
  });

  it('sends the management app through the Worker, not as a static file without its headers', () => {
    expect(build().assets.runWorkerFirst).toEqual(
      expect.arrayContaining(['/app', '/app/', '/app/index.html']),
    );
  });

  it('refuses to build a deploy without DAYMARK_BASE_URL', () => {
    delete process.env.DAYMARK_BASE_URL;
    expect(() => build('production')).toThrow(/DAYMARK_BASE_URL/);
    expect(build().env.DAYMARK_BASE_URL).toEqual({ type: 'text', value: 'http://localhost:8787' });
  });

  it('answers on the base URL’s own domain only', () => {
    process.env.DAYMARK_BASE_URL = 'https://daymark.example.com';
    const own = build('production');
    expect(own.domains).toEqual(['daymark.example.com']);
    expect(own.workersDev).toBe(false);
    process.env.DAYMARK_BASE_URL = 'https://daymark.someone.workers.dev';
    const dev = build('production');
    expect(dev.domains).toEqual([]);
    expect(dev.workersDev).toBe(true);
  });

  it('takes plain settings from the environment, and never a secret', () => {
    process.env.DAYMARK_BASE_URL = 'https://daymark.example.com';
    process.env.DAYMARK_MODE = 'multi-user';
    process.env.DAYMARK_CONTACT_EMAIL = 'hello@example.com';
    process.env.DAYMARK_SECRET = 'not-to-be-stored-in-plain-text-0123456789';
    process.env.DAYMARK_GOOGLE_CLIENT_SECRET = 'nor-this';
    const { env } = build('production');
    expect(env.DAYMARK_MODE).toEqual({ type: 'text', value: 'multi-user' });
    expect(env.DAYMARK_CONTACT_EMAIL).toEqual({ type: 'text', value: 'hello@example.com' });
    expect(env.DAYMARK_SECRET).toBeUndefined();
    expect(env.DAYMARK_GOOGLE_CLIENT_SECRET).toBeUndefined();
  });
});

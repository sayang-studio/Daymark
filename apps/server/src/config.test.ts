import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadConfig } from './config';

describe('loadConfig', () => {
  it('has defaults that work on a laptop', () => {
    const config = loadConfig({});
    expect(config.baseUrl.origin).toBe('http://localhost:3000');
    expect(config.port).toBe(3000);
    expect(config.databasePath).toBe(resolve('data', 'daymark.db'));
  });

  it('reads the environment', () => {
    const config = loadConfig({
      DAYMARK_BASE_URL: 'https://daymark.example.com',
      DAYMARK_DATA_DIR: '/var/lib/daymark',
      PORT: '8080',
    });
    expect(config).toMatchObject({ port: 8080, databasePath: '/var/lib/daymark/daymark.db' });
    expect(config.baseUrl.origin).toBe('https://daymark.example.com');
  });

  it('stops with a reason on a bad value', () => {
    expect(() => loadConfig({ PORT: 'eighty' })).toThrow(/PORT/);
    expect(() => loadConfig({ DAYMARK_BASE_URL: 'ftp://x' })).toThrow(/DAYMARK_BASE_URL/);
    expect(() => loadConfig({ DAYMARK_BASE_URL: 'https://x.example.com/app' })).toThrow(/origin/);
  });

  it('reads the mode and the first owner, both or neither', () => {
    const config = loadConfig({
      DAYMARK_MODE: 'single-owner',
      DAYMARK_OWNER_EMAIL: 'ana@example.com',
      DAYMARK_OWNER_PASSWORD: 'a long enough password',
    });
    expect(config.mode).toBe('single-owner');
    expect(config.owner).toEqual({
      email: 'ana@example.com',
      password: 'a long enough password',
      name: 'Owner',
    });
    expect(loadConfig({}).owner).toBeUndefined();
    expect(() => loadConfig({ DAYMARK_OWNER_EMAIL: 'ana@example.com' })).toThrow(/both/);
    expect(() => loadConfig({ DAYMARK_MODE: 'solo' })).toThrow(/DAYMARK_MODE/);
    expect(() => loadConfig({ DAYMARK_SECRET: 'short' })).toThrow(/DAYMARK_SECRET/);
  });
});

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
});

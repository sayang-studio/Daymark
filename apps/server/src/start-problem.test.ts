// What a Worker that can't start answers.
import { describe, expect, it } from 'vitest';

import { loadConfig } from './config';
import { ConfigProblem, checkedConfig, startProblem } from './start-problem';

describe('a Worker that can’t start', () => {
  it('names the variable that is wrong, and not its value', async () => {
    let error: unknown;
    try {
      checkedConfig(() =>
        loadConfig({ DAYMARK_BASE_URL: 'https://daymark.example', DAYMARK_SECRET: 'too-short' }),
      );
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigProblem);
    const res = startProblem(error);
    expect(res.status).toBe(500);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.text();
    expect(body).toContain('DAYMARK_SECRET');
    expect(body).not.toContain('too-short');
  });

  it('names the variable of a service account that isn’t one', () => {
    for (const value of ['null', '[]', '"text"', 'not json']) {
      expect(() =>
        loadConfig({ DAYMARK_PLAY_PACKAGE: 'app.example', DAYMARK_PLAY_SERVICE_ACCOUNT: value }),
      ).toThrow(/^DAYMARK_PLAY_SERVICE_ACCOUNT/);
    }
  });

  it('keeps any other reason to the log', async () => {
    const body = await startProblem(new Error('no such table: users')).text();
    expect(body).not.toContain('users');
    expect(body).toContain('log');
  });

  it('gives a good configuration back', () => {
    expect(checkedConfig(() => loadConfig({})).mode).toBe('multi-user');
  });
});

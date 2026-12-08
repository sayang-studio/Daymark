// Tests for the update check against Daymark's releases.
import { describe, expect, it } from 'vitest';

import { TAGS_URL, newestRelease, parseVersion, updateChecker } from './update';

const tags = (...names: string[]) => Response.json(names.map((name) => ({ name })));

describe('releases', () => {
  it('reads release tags and picks the newest, leaving out pre-releases', () => {
    expect(parseVersion('v1.10.0')).toEqual([1, 10, 0]);
    expect(parseVersion('v1.2.0-beta.1')).toBeNull();
    expect(newestRelease(['v1.2.0', 'v1.10.0', 'v1.9.9', 'v2.0.0-rc.1', 'nightly'])).toBe(
      'v1.10.0',
    );
    expect(newestRelease([])).toBeNull();
  });
});

describe('the update check', () => {
  it('asks nobody while it is off', async () => {
    const calls: string[] = [];
    const status = updateChecker({
      current: 'v1.0.0',
      fetcher: (url) => {
        calls.push(String(url));
        return Promise.resolve(tags('v2.0.0'));
      },
    });
    expect(await status(false)).toMatchObject({ enabled: false, latest: null, newer: false });
    expect(calls).toEqual([]);
  });

  it('asks GitHub at most once a day, failures included', async () => {
    let t = Date.parse('2027-01-05T10:00:00Z');
    const calls: string[] = [];
    let answer: () => Response = () => tags('v1.0.0', 'v1.1.0');
    const status = updateChecker({
      current: 'v1.0.0',
      now: () => t,
      fetcher: (url) => {
        calls.push(String(url));
        return Promise.resolve(answer());
      },
    });
    expect(await status(true)).toMatchObject({
      current: 'v1.0.0',
      latest: 'v1.1.0',
      newer: true,
      checkedAt: '2027-01-05T10:00:00.000Z',
    });
    t += 23 * 3_600_000;
    await status(true);
    expect(calls).toEqual([TAGS_URL]);

    t += 3_600_000;
    answer = () => new Response('rate limited', { status: 403 });
    expect(await status(true)).toMatchObject({ latest: 'v1.1.0', error: 'GitHub answered 403' });
    t += 3_600_000;
    await status(true);
    expect(calls).toHaveLength(2);
  });

  it('never calls a build from source out of date', async () => {
    const status = updateChecker({
      current: undefined,
      fetcher: () => Promise.resolve(tags('v9.0.0')),
    });
    expect(await status(true)).toMatchObject({ current: null, latest: 'v9.0.0', newer: false });
  });
});

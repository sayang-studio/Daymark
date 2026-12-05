// The fixtures every test shares: one seeded Daymark per worker, and a signed-in owner.
import { test as base, expect, request, type Cookie } from '@playwright/test';

import { Api } from './api';
import { startDaymark, type Daymark } from './server';

type WorkerFixtures = { daymark: Daymark; ownerCookies: Cookie[] };
type TestFixtures = { api: Api; owner: Api };

export const test = base.extend<TestFixtures, WorkerFixtures>({
  daymark: [
    async ({}, use) => {
      const daymark = await startDaymark();
      await use(daymark);
      await daymark.stop();
    },
    { scope: 'worker' },
  ],
  // Signed in once per worker: sign-in is rate limited, as it should be.
  ownerCookies: [
    async ({ daymark }, use) => {
      const context = await request.newContext({ baseURL: daymark.url });
      await new Api(context, daymark.url).signIn();
      const { cookies } = await context.storageState();
      await context.dispose();
      await use(cookies);
    },
    { scope: 'worker' },
  ],
  baseURL: async ({ daymark }, use) => use(daymark.url),
  /** The API in the page's cookie jar, not signed in. */
  api: async ({ page, daymark }, use) => use(new Api(page.request, daymark.url)),
  /** The same, signed in as the owner, so `page` is signed in too. */
  owner: async ({ api, page, ownerCookies }, use) => {
    await page.context().addCookies(ownerCookies);
    await use(api);
  },
});

export { expect };

/** A name no other test in this worker uses, so tests sharing a server don't collide. */
export const unique = (name: string) => `${name} ${Math.random().toString(36).slice(2, 7)}`;

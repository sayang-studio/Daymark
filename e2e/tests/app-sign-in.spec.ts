// Signing in to the Android app through the web (M49): the page the app opens, and the code it gets.
import { createHash, randomBytes } from 'node:crypto';

import { test as base, expect } from '@playwright/test';

import { expectNoSeriousA11yIssues } from '../support/axe';
import { OWNER, startDaymark, type Daymark } from '../support/server';

// Its own server: the others share theirs signed in, and this starts signed out.
const test = base.extend<{ fresh: Daymark }>({
  fresh: async ({}, use) => {
    const daymark = await startDaymark();
    await use(daymark);
    await daymark.stop();
  },
});

test('the app signs in through the web page and gets a key that works once asked for', async ({
  page,
  fresh,
  request,
}) => {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(24).toString('base64url');
  // Newer apps ask for the verified way back; a server that vouches for no app doesn't give it.
  await page.goto(`${fresh.url}/app/connect?challenge=${challenge}&state=${state}&back=link`);
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Sign in to the app' })).toBeVisible();
  await expect(page.getByText(OWNER.email)).toBeVisible();
  if (test.info().project.name !== 'firefox') await expectNoSeriousA11yIssues(page);
  await page.getByRole('button', { name: 'Continue in the app' }).click();

  // No app here to open: the page offers the same link by hand.
  const link = await page.getByRole('link', { name: 'Open the app' }).getAttribute('href');
  const back = new URL(link ?? '');
  expect(`${back.protocol}//${back.host}`).toBe('daymark://auth');
  expect(back.searchParams.get('state')).toBe(state);

  const swap = () =>
    request.post(`${fresh.url}/api/app/token`, {
      data: { code: back.searchParams.get('code'), verifier },
    });
  const first = await swap();
  expect(first.status()).toBe(201);
  const { token } = (await first.json()) as { token: string };
  const decks = await request.get(`${fresh.url}/api/decks`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(decks.status()).toBe(200);
  expect((await swap()).status()).toBe(400);
});

const linked = base.extend<{ fresh: Daymark }>({
  fresh: async ({}, use) => {
    const daymark = await startDaymark({ appLinks: true });
    await use(daymark);
    await daymark.stop();
  },
});

linked(
  'a browser that keeps the verified way back still leads to the app',
  async ({ page, fresh, request }) => {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const state = randomBytes(24).toString('base64url');
    const asked: string[] = [];
    page.on('request', (r) => asked.push(r.url()));
    await page.goto(`${fresh.url}/app/connect?challenge=${challenge}&state=${state}&back=link`);
    await page.getByLabel('Email').fill(OWNER.email);
    await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: 'Continue in the app' }).click();

    // Nothing here takes the address from the browser, so its page offers the app's own scheme.
    await page.waitForURL(`${fresh.url}/app/connected`);
    await expect(page.getByRole('heading', { name: 'Back to the app' })).toBeVisible();
    if (test.info().project.name !== 'firefox') await expectNoSeriousA11yIssues(page);
    const link = await page.getByRole('link', { name: 'Open the app' }).getAttribute('href');
    const back = new URL(link ?? '');
    const code = back.searchParams.get('code') ?? '';
    expect(`${back.protocol}//${back.host}`).toBe('daymark://auth');
    expect(back.searchParams.get('state')).toBe(state);

    // The browser went by the verified address, and no request's address or query held the code.
    const sent = asked.map((url) => url.split('#')[0] ?? '');
    expect(sent).toContain(`${fresh.url}/connected`);
    expect(sent.filter((url) => url.includes(code))).toEqual([]);

    const swap = await request.post(`${fresh.url}/api/app/token`, { data: { code, verifier } });
    expect(swap.status()).toBe(201);

    // Opened again, the page has nothing left to give.
    await page.reload();
    await expect(page.getByText('This sign-in is over.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open the app' })).toHaveCount(0);
  },
);

linked(
  'an app that doesn’t ask for the verified way back gets its own scheme',
  async ({ page, fresh }) => {
    const query = `challenge=${'a'.repeat(43)}&state=${'b'.repeat(22)}`;
    await page.goto(`${fresh.url}/app/connect?${query}&back=https://example.com`);
    await page.getByLabel('Email').fill(OWNER.email);
    await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: 'Continue in the app' }).click();
    const link = page.getByRole('link', { name: 'Open the app' });
    await expect(link).toHaveAttribute('href', /^daymark:\/\/auth\?/);
    expect(new URL(page.url()).pathname).toBe('/app/connect');
  },
);

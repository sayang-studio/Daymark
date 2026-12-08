// The first sign-up on an empty instance.
import { test as base, expect } from '@playwright/test';

import { startDaymark, type Daymark } from '../support/server';

// A server of its own with no account yet: the first visitor sets it up.
const test = base.extend<{ fresh: Daymark }>({
  fresh: async ({}, use) => {
    const daymark = await startDaymark({ owner: false });
    await use(daymark);
    await daymark.stop();
  },
});

test('the first sign-up creates the admin and starts the first deck', async ({ page, fresh }) => {
  await page.goto(`${fresh.url}/app`);
  await expect(page.getByRole('heading', { name: 'Welcome to Daymark' })).toBeVisible();

  await page.getByLabel('Your name').fill('Juno Marsh');
  await page.getByLabel('Email').fill('juno@example.test');
  await page.getByLabel('Password').fill('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  // The browser's own validation keeps a password under 10 characters from being sent.
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeHidden();

  await page.getByLabel('Password').fill('a long fictional passphrase');
  await page.getByRole('button', { name: 'Create account' }).click();
  // A new account goes to the guided first deck (M18), which it may skip.
  await expect(
    page.getByRole('heading', { name: 'What are you looking forward to?' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Skip, take me to my decks' }).click();
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();

  // The first account is the admin: it reaches the instance settings.
  await page.goto(`${fresh.url}/app/settings`);
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();

  // Nobody else can sign up now: registration starts closed.
  const instance = await page.request.get(`${fresh.url}/api/instance`);
  expect(((await instance.json()) as { signUp: string }).signUp).toBe('closed');
});

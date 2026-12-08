// Sharing a deck by link and by password.
import type { Browser, Page } from '@playwright/test';

import { expect, test, unique } from '../support/fixtures';

/** A visitor: a browser of their own, never signed in. */
async function visitor(browser: Browser, baseURL: string): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  return context.newPage();
}

const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

test('share a deck by link, with a short link', async ({ page, owner, browser, daymark }) => {
  const name = unique('Cabin weekend');
  const deck = await owner.createDeck({
    name,
    moments: [{ headline: 'Snow on the pines', localDateTime: '2031-01-15T16:00' }],
  });
  const guest = await visitor(browser, daymark.url);

  // Private to begin with: a visitor can't tell it exists.
  const before = await guest.goto(`/d/${deck.id}`);
  expect(before?.status()).toBe(404);
  await expect(guest.getByRole('heading', { name: 'This deck isn’t here' })).toBeVisible();

  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share and access' });
  // The choice is saved first and shown once the server took it.
  const linkOnly = dialog.getByRole('radio', { name: /Anyone with the link\b(?! and)/ });
  await linkOnly.click();
  await expect(linkOnly).toBeChecked();
  await expect(dialog.getByRole('img', { name: /QR code for/ })).toBeVisible();

  await dialog.getByRole('button', { name: 'Short link' }).click();
  const slug = slugOf(name);
  await dialog.getByLabel('Short name').fill(slug);
  await dialog.getByLabel('Short name').press('Enter');
  await expect(dialog.getByLabel('Link', { exact: true })).toHaveValue(`${daymark.url}/d/${slug}`);
  await dialog.getByRole('button', { name: 'Done' }).click();

  const shared = await guest.goto(`/d/${slug}`);
  expect(shared?.status()).toBe(200);
  await expect(guest.getByRole('heading', { name, level: 1 })).toBeVisible();
  await expect(guest.getByRole('heading', { name: 'Snow on the pines' })).toBeVisible();
  // The long link keeps working beside the short one.
  await guest.goto(`/d/${deck.id}`);
  await expect(guest.getByRole('heading', { name, level: 1 })).toBeVisible();
  await guest.context().close();
});

test('share a deck by password: visitors pass the gate, the owner never sees it', async ({
  page,
  owner,
  browser,
  daymark,
}) => {
  const name = unique('Surprise party');
  const deck = await owner.createDeck({
    name,
    moments: [{ headline: 'Lights off, everyone hide', localDateTime: '2031-05-02T20:00' }],
  });

  await page.goto('/app');
  const card = page.locator('article.card').filter({ has: page.getByRole('heading', { name }) });
  await card.getByRole('button', { name: 'Share' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share and access' });
  await dialog.getByRole('radio', { name: /Anyone with the link and password/ }).click();
  await dialog.getByLabel('Deck password').fill('marzipan cake');
  await dialog.getByRole('button', { name: 'Set password' }).click();
  await expect(dialog.getByLabel('Change the password')).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();

  // The owner goes straight in, with a note that visitors need the password.
  await page.goto(`/d/${deck.id}`);
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await expect(page.getByText('Visitors need the password; you don’t.')).toBeVisible();

  const guest = await visitor(browser, daymark.url);
  await guest.goto(`/d/${deck.id}`);
  await expect(guest.getByRole('heading', { name, level: 1 })).toBeVisible();
  await expect(guest.getByRole('heading', { name: 'Lights off, everyone hide' })).toBeHidden();

  await guest.getByLabel('Password').fill('wrong guess');
  await guest.getByRole('button', { name: 'Open deck' }).click();
  await expect(guest.getByText('That isn’t the password.', { exact: false })).toBeVisible();
  await expect(guest.getByLabel('Password')).toHaveAttribute('aria-invalid', 'true');

  await guest.getByLabel('Password').fill('marzipan cake');
  await guest.getByRole('button', { name: 'Open deck' }).click();
  await expect(guest.getByRole('heading', { name: 'Lights off, everyone hide' })).toBeVisible();
  // The unlock lasts: a reload stays inside.
  await guest.reload();
  await expect(guest.getByRole('heading', { name: 'Lights off, everyone hide' })).toBeVisible();
  await guest.context().close();
});

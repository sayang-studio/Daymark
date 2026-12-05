// M30: an admin allows discoverable decks, an owner makes a deck discoverable in Share and access,
// visitors find it at /explore, and an admin takes it out of the gallery again.
import type { Browser } from '@playwright/test';

import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';

async function visitor(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL });
  return context.newPage();
}

test('make a deck discoverable and find it in the gallery', async ({
  page,
  owner,
  api,
  browser,
  daymark,
}) => {
  const name = unique('Harbour Lights');
  const deck = await owner.createDeck({
    name,
    access: 'link',
    moments: [
      {
        headline: 'A covered surprise',
        localDateTime: '2031-03-01T18:00',
        reveal: { localDateTime: '2031-02-28T18:00', timeZone: 'UTC' },
      },
      { headline: 'Lanterns on the water', localDateTime: '2031-06-21T21:00' },
    ],
  });
  const before = await owner.settings();
  const guest = await visitor(browser, daymark.url);
  try {
    // Off by default: no gallery, and the dialog offers no switch.
    expect((await guest.goto('/explore'))?.status()).toBe(404);

    await page.goto('/app/settings');
    const allow = page.getByRole('button', { name: 'Allow discoverable decks' });
    await expect(allow).toHaveAttribute('aria-pressed', 'false');
    await allow.click();
    await expect(allow).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: 'Gallery' })).toBeVisible();

    await page.goto(`/app/decks/${deck.id}`);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Share and access' });
    const discoverable = dialog.getByRole('button', { name: 'Discoverable' });
    await expect(discoverable).toHaveAttribute('aria-pressed', 'false');
    await discoverable.click();
    await expect(discoverable).toHaveAttribute('aria-pressed', 'true');
    await dialog.getByRole('button', { name: 'Done' }).click();

    await guest.goto('/explore');
    const tile = guest.getByRole('link', { name: new RegExp(name) });
    await expect(tile).toBeVisible();
    await expect(tile).toContainText('Next: Lanterns on the water');
    await expect(guest.getByText('A covered surprise')).toHaveCount(0);
    await expectNoSeriousA11yIssues(guest);
    await tile.click();
    await expect(guest.getByRole('heading', { name, level: 1 })).toBeVisible();

    // An admin takes it out; the owner still has it and sees why.
    await page.goto('/app/settings');
    await page.getByRole('button', { name: `Hide: ${name}` }).click();
    await expect(page.getByRole('button', { name: `Show again: ${name}` })).toBeVisible();
    await guest.goto('/explore');
    await expect(guest.getByRole('link', { name: new RegExp(name) })).toHaveCount(0);
    await page.goto(`/app/decks/${deck.id}`);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(page.getByText('An admin took this deck out of the gallery.')).toBeVisible();
  } finally {
    await api.updateDeck(deck.id, { discoverable: false });
    await api.updateSettings({ discoverableDecks: before.discoverableDecks });
    await guest.context().close();
  }
});

test('a password deck can’t be made discoverable', async ({ page, owner, api }) => {
  const deck = await owner.createDeck({
    name: unique('Family only'),
    access: 'password',
    password: 'a secret one',
    moments: [{ headline: 'Sunday lunch', localDateTime: '2031-05-04T12:00' }],
  });
  const before = await owner.settings();
  try {
    await api.updateSettings({ discoverableDecks: true });
    await page.goto(`/app/decks/${deck.id}`);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Share and access' });
    await expect(dialog.getByRole('button', { name: 'Discoverable' })).toBeDisabled();
    await expect(dialog.getByText(/without a password, can be discoverable/)).toBeVisible();
  } finally {
    await api.updateSettings({ discoverableDecks: before.discoverableDecks });
  }
});

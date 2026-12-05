// Reveals (M25): a moment kept a surprise in the editor, its cover for visitors, the page loading
// again at the reveal, and the doors opening once (not at all under reduced motion).
import type { Browser } from '@playwright/test';

import { expect, test, unique } from '../support/fixtures';

/** A local time in UTC, `seconds` from now, as the API takes it. */
const inSeconds = (seconds: number) =>
  new Date(Date.now() + seconds * 1000).toISOString().slice(0, 19);

async function visitor(browser: Browser, baseURL: string, reducedMotion = false) {
  const context = await browser.newContext({
    baseURL,
    reducedMotion: reducedMotion ? 'reduce' : 'no-preference',
  });
  return context.newPage();
}

test('keep a moment a surprise in the editor', async ({ page, owner, browser, daymark }) => {
  const deck = await owner.createDeck({
    name: unique('Advent at the cabin'),
    access: 'link',
    moments: [{ headline: 'Sledging on the long hill', localDateTime: '2031-12-18T07:00' }],
  });
  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Keep it a surprise' }).click();
  await page.getByLabel('Reveal on').fill('2031-12-17');
  await page.getByLabel('At', { exact: true }).fill('19:00');
  await expect(page.getByRole('status').filter({ hasText: 'All changes saved' })).toBeVisible();
  const rows = page.getByRole('region', { name: 'Moments' }).getByRole('listitem');
  await expect(rows.first()).toContainText('Covered until 17 Dec');
  // Owners see the moment itself in the preview.
  await expect(
    page.getByRole('complementary', { name: 'Live preview' }).getByRole('heading', {
      name: 'Sledging on the long hill',
    }),
  ).toBeVisible();
  const saved = await owner.deck(deck.id);
  expect(saved.events[0]).toMatchObject({
    reveal: { localDateTime: '2031-12-17T19:00', timeZone: 'UTC' },
  });

  const guest = await visitor(browser, daymark.url);
  await guest.goto(`/d/${deck.id}`);
  await expect(guest.getByRole('heading', { name: 'Revealed on 17 December 2031' })).toBeVisible();
  await expect(guest.getByText('Sledging on the long hill')).toHaveCount(0);
  await guest.context().close();
});

test('the page opens a surprise at its reveal, with the doors opening once', async ({
  owner,
  browser,
  daymark,
}) => {
  test.slow();
  const deck = await owner.createDeck({
    name: unique('A trip for Ben'),
    access: 'link',
    moments: [
      {
        headline: 'A week in Lisbon',
        localDateTime: '2031-02-14T09:40',
        reveal: { localDateTime: inSeconds(6), timeZone: 'UTC' },
      },
    ],
  });
  const guest = await visitor(browser, daymark.url);
  await guest.goto(`/d/${deck.id}`);
  await expect(guest.locator('.dm-covered')).toBeVisible();
  await expect(guest.getByText('A week in Lisbon')).toHaveCount(0);
  // At the reveal the page loads again, now with the moment, and its doors open.
  const moment = guest.locator('section[data-revealed]');
  await expect(guest.getByRole('heading', { name: 'A week in Lisbon' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(moment).toHaveClass(/dm-unveil/);
  // Once: the next visit shows it as it is.
  await guest.reload();
  await expect(guest.getByRole('heading', { name: 'A week in Lisbon' })).toBeVisible();
  await expect(moment).not.toHaveClass(/dm-unveil/);
  await guest.context().close();

  const calm = await visitor(browser, daymark.url, true);
  await calm.goto(`/d/${deck.id}`);
  await expect(calm.getByRole('heading', { name: 'A week in Lisbon' })).toBeVisible();
  await expect(calm.locator('section[data-revealed]')).not.toHaveClass(/dm-unveil/);
  await expect(calm.locator('.dm-veil')).toBeHidden();
  await calm.context().close();
});

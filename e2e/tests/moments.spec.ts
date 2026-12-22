// Sharing one moment (M15): its own link, alone or in its deck, and the preview card a link shows.
import type { Browser, Page } from '@playwright/test';

import { expect, test, unique } from '../support/fixtures';

async function visitor(browser: Browser, baseURL: string): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  return context.newPage();
}

const ogImage = (page: Page) => page.locator('meta[property="og:image"]').getAttribute('content');

test('share one moment by itself, with its own link preview', async ({
  page,
  owner,
  browser,
  daymark,
}) => {
  const name = unique('Lisbon trip');
  const deck = await owner.createDeck({
    name,
    access: 'link',
    moments: [
      { headline: 'Flight to Lisbon', localDateTime: '2031-03-01T09:00' },
      { headline: 'Fado night in Alfama', localDateTime: '2031-03-03T21:00' },
    ],
  });
  const fado = deck.events.find((e) => e.headline === 'Fado night in Alfama');
  if (!fado) throw new Error('No moment');

  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share and access' });
  const link = dialog.getByLabel('Link', { exact: true });
  await expect(link).toHaveValue(`${daymark.url}/d/${deck.id}`);

  await dialog.getByLabel('What to share').selectOption({ label: 'Fado night in Alfama' });
  await expect(link).toHaveValue(`${daymark.url}/d/${deck.id}/${fado.id}`);
  await expect(dialog.getByText('Scan to open this moment')).toBeVisible();
  await dialog.getByRole('button', { name: 'Only this moment' }).click();
  await expect(link).toHaveValue(`${daymark.url}/d/${deck.id}/${fado.id}?alone`);

  // The preview card the link shows, painted by the server.
  const preview = dialog.getByRole('img', { name: /Link preview/ });
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1200);
  await dialog.getByRole('button', { name: 'Done' }).click();

  const guest = await visitor(browser, daymark.url);
  await guest.goto(`/d/${deck.id}/${fado.id}?alone`);
  await expect(guest.getByRole('heading', { name: 'Fado night in Alfama' })).toBeVisible();
  await expect(guest.getByRole('heading', { name: 'Flight to Lisbon' })).toHaveCount(0);
  await expect(guest.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    /^Fado night in Alfama, in \d+ days$/,
  );
  const card = await guest.request.get((await ogImage(guest)) ?? '');
  expect(card.status()).toBe(200);
  expect(card.headers()['content-type']).toBe('image/jpeg');

  // Without `?alone` the deck opens on the moment, the rest one swipe away.
  await guest.goto(`/d/${deck.id}/${fado.id}`);
  await expect(guest.getByRole('heading', { name: 'Fado night in Alfama' })).toBeInViewport();
  await expect(guest.getByRole('heading', { name: 'Flight to Lisbon' })).toHaveCount(1);
  await guest.context().close();
});

test('a password deck’s moment link shows the gate and a neutral card', async ({
  owner,
  browser,
  daymark,
}) => {
  const deck = await owner.createDeck({
    name: unique('Surprise trip'),
    access: 'password',
    password: 'pastel de nata',
    moments: [{ headline: 'Off to the coast', localDateTime: '2031-06-01T08:00' }],
  });
  const moment = deck.events[0];
  if (!moment) throw new Error('No moment');

  const guest = await visitor(browser, daymark.url);
  await guest.goto(`/d/${deck.id}/${moment.id}`);
  await expect(guest.getByLabel('Password')).toBeVisible();
  await expect(guest.getByRole('heading', { name: 'Off to the coast' })).toHaveCount(0);
  const card = await guest.request.get((await ogImage(guest)) ?? '');
  expect(card.status()).toBe(200);

  await guest.getByLabel('Password').fill('pastel de nata');
  await guest.getByRole('button', { name: 'Open deck' }).click();
  // Back on the moment's own address.
  await expect(guest).toHaveURL(new RegExp(`/d/${deck.id}/${moment.id}$`));
  await expect(guest.getByRole('heading', { name: 'Off to the coast' })).toBeVisible();
  await guest.context().close();
});

test('a moment’s page keeps an address that opens on the same moment after the order changes', async ({
  owner,
  browser,
  daymark,
}) => {
  const deck = await owner.createDeck({
    name: unique('Three swims'),
    access: 'link',
    moments: [
      { headline: 'Lake swim', localDateTime: '2031-06-01T08:00' },
      { headline: 'Sea swim', localDateTime: '2031-07-01T08:00' },
    ],
  });
  const [lake, sea] = deck.events;
  if (!lake || !sea) throw new Error('No moments');
  const guest = await visitor(browser, daymark.url);
  await guest.goto(`/d/${deck.id}/${sea.id}`);
  await expect(guest.getByRole('button', { name: 'Go to Sea swim' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  expect(new URL(guest.url()).hash).toBe('');
  await guest.getByRole('button', { name: 'Go to Lake swim' }).click();
  await expect(guest).toHaveURL(new RegExp(`/d/${deck.id}/${sea.id}#${lake.id}$`));
  const copied = guest.url();

  // The lake swim moves past the sea swim: by number the link would open the wrong one now.
  await owner.updateEvent(deck.id, lake.id, { localDateTime: '2031-08-01T08:00' });
  const other = await visitor(browser, daymark.url);
  await other.goto(copied);
  await expect(other.getByRole('button', { name: 'Go to Lake swim' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await other.getByRole('button', { name: 'Go to Sea swim' }).click();
  await expect(other).toHaveURL(new RegExp(`/d/${deck.id}/${sea.id}$`));
  await guest.context().close();
  await other.context().close();
});

test('“Add to calendar” gives the opening moment’s file without JavaScript', async ({
  owner,
  browser,
  daymark,
}) => {
  const deck = await owner.createDeck({
    name: unique('Fjord week'),
    access: 'link',
    moments: [{ headline: 'Night train', localDateTime: '2031-06-01T21:00' }],
  });
  const context = await browser.newContext({ baseURL: daymark.url, javaScriptEnabled: false });
  const guest = await context.newPage();
  await guest.goto(`/d/${deck.id}`);
  const downloading = guest.waitForEvent('download');
  await guest.getByRole('link', { name: 'Add to calendar' }).click();
  expect((await downloading).suggestedFilename()).toBe('night-train.ics');
  await context.close();

  // With it, the same place is the button that opens the sheet.
  const scripted = await visitor(browser, daymark.url);
  await scripted.goto(`/d/${deck.id}`);
  await scripted.getByRole('button', { name: 'Add to calendar' }).press('Enter');
  await expect(scripted.getByRole('dialog', { name: 'Add to calendar' })).toBeVisible();
  await scripted.context().close();
});

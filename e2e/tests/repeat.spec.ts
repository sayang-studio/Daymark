// M46: a moment set to repeat every year counts to its next time in the dashboard and the deck,
// with `{years}` filled in from the year it counts from.
import { expect, test, unique } from '../support/fixtures';

test('a birthday repeats every year and counts its years', async ({
  page,
  owner,
  browser,
  daymark,
}) => {
  const name = unique('Birthdays');
  const deck = await owner.createDeck({
    name,
    access: 'link',
    moments: [{ headline: 'Mia turns {years}', localDateTime: '1996-05-10T09:00' }],
  });
  // The next 10 May from today: this year's until its day is over, else next year's.
  const today = new Date();
  const year =
    today.getUTCMonth() < 4 || (today.getUTCMonth() === 4 && today.getUTCDate() <= 10)
      ? today.getUTCFullYear()
      : today.getUTCFullYear() + 1;
  const headline = `Mia turns ${String(year - 1996)}`;

  await page.goto(`/app/decks/${deck.id}`);
  await page.getByLabel('Repeat').selectOption({ label: 'Every year' });
  await expect(page.locator('#repeat-hint')).toContainText('After the day, it counts to the next');
  await page.getByLabel('Count years from (optional)').fill('1996');
  await expect(page.locator('#repeat-hint')).toContainText(
    `Write {years} in the text to show ${String(year - 1996)}`,
  );
  await expect(page.getByRole('status').filter({ hasText: 'All changes saved' })).toBeVisible();
  const saved = await owner.deck(deck.id);
  expect(saved.events[0]?.repeat).toEqual({ every: 'year', startYear: 1996 });

  await page.goto('/app');
  const card = page.locator('article.card').filter({ hasText: name });
  await expect(card.locator('.next')).toHaveText(headline);
  await expect(card.locator('.days')).not.toContainText('arrived');

  const context = await browser.newContext({ baseURL: daymark.url });
  const guest = await context.newPage();
  await guest.goto(`/d/${deck.id}`);
  const moment = guest.locator('.dm-moment').first();
  await expect(moment.getByRole('heading', { name: headline })).toBeVisible();
  await expect(moment).toHaveAttribute('data-state', 'counting');
  const instant = Number(await moment.getAttribute('data-instant'));
  expect(new Date(instant).getUTCFullYear()).toBe(year);
  await context.close();
});

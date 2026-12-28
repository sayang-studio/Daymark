// M57: on a phone the editor's rarer parts are rows with their value; a wide screen shows them all.
import { expect, test, unique } from '../support/fixtures';

test('folds the rarer parts on a phone, and keeps what is written in them', async ({
  page,
  owner,
}) => {
  const deck = await owner.createDeck({
    name: unique('A week in Lisbon'),
    moments: [{ headline: 'A week of sun', localDateTime: '2031-06-12T12:00' }],
  });
  await owner.updateEvent(deck.id, deck.events[0]?.id ?? '', {
    route: { from: 'Home', to: 'Lisbon' },
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/decks/${deck.id}`);
  // The rows, not the switches inside them, which have the same names.
  const row = (name: string | RegExp) =>
    page.locator('.fold-row').and(page.getByRole('button', { name }));

  await expect(row('Travel route Home to Lisbon')).toHaveAttribute('aria-expanded', 'false');
  await expect(row(/^Theme The deck’s, /)).toBeVisible();
  await expect(row(/^Countdown The deck’s, /)).toBeVisible();
  await expect(row('The day itself No programme')).toBeVisible();
  await expect(page.getByLabel('From', { exact: true })).toBeHidden();

  await row('Travel route Home to Lisbon').click();
  await page.getByLabel('To', { exact: true }).fill('Porto');
  await row(/^Travel route/).click();
  await expect(row('Travel route Home to Porto')).toBeVisible();

  await row(/^Keep it a surprise/).click();
  await page.getByRole('button', { name: 'Keep it a surprise', exact: true }).click();
  await expect(row(/^Keep it a surprise Until 12 June 2031 at 12:00/)).toBeVisible();

  // A programme item without its name yet isn't saved, but isn't lost by folding or turning either.
  await row('The day itself No programme').click();
  await page.getByRole('button', { name: 'Add a programme' }).click();
  await page.getByLabel(/Where \(optional\)/).fill('Linden Chapel');
  await row(/^The day itself/).click();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByLabel(/Where \(optional\)/)).toHaveValue('Linden Chapel');
  await expect(page.getByRole('heading', { name: 'Travel route' })).toBeVisible();
  await expect(row(/^The day itself/)).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

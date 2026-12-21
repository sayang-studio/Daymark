// Visitors' views, the health check and the update check.
import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';

test('visitors’ views show on the card and in deck settings; the owner’s own don’t', async ({
  page,
  owner,
  browser,
  browserName,
  daymark,
}) => {
  const name = unique('Harbour lights');
  const deck = await owner.createDeck({
    name,
    access: 'link',
    moments: [{ headline: 'Boats in a row', localDateTime: '2031-07-04T21:00' }],
  });

  // The owner looks first: not a view.
  await page.goto(`/d/${deck.id}`);
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();

  const context = await browser.newContext({ baseURL: daymark.url });
  const guest = await context.newPage();
  for (let i = 0; i < 2; i++) {
    await guest.goto(`/d/${deck.id}`);
    await expect(guest.getByRole('heading', { name, level: 1 })).toBeVisible();
  }
  await context.close();

  await page.goto('/app');
  const card = page.locator('article.card').filter({ has: page.getByRole('heading', { name }) });
  await expect(card.getByText('2 views')).toBeVisible();

  await card.getByRole('button', { name: `More actions for ${name}` }).click();
  await page.getByRole('button', { name: 'Deck settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Deck settings' });
  await expect(dialog.getByText('views in the last 30 days')).toBeVisible();
  await expect(dialog.locator('.views-number')).toHaveText('2');
  // The chart's numbers are a table for screen readers.
  const table = dialog.getByRole('table', { name: 'Views per day, last 30 days' });
  await expect(table.getByRole('row')).toHaveCount(31);
  // Axe crashes Firefox's page on CI here, as in the share dialog (m29.md, Later); the other two run it.
  if (browserName !== 'firefox') await expectNoSeriousA11yIssues(page);
});

test('health reports the database and storage for uptime monitors', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: 'ok', database: 'ok', storage: 'ok' });
});

test('admins find the update check in settings, off until they turn it on', async ({
  page,
  owner,
}) => {
  void owner;
  await page.goto('/app/settings/updates');
  const updates = page.getByRole('region', { name: 'Updates' });
  await expect(updates.getByRole('button', { name: 'Tell me about new versions' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(updates.getByText('This Daymark is built from source.')).toBeVisible();
});

// After the day (M26): a past moment becomes a memory in the editor, a deck chooses what visitors
// see of past moments, a finished deck goes to the Archive and back, and a year in review is made.
import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';

const PAST = '2025-10-25T08:00';
const SOON = '2031-06-12T19:30';

test('a past moment becomes a memory with a note and a photo from the day', async ({
  page,
  owner,
}) => {
  const deck = await owner.createDeck({
    name: unique('Lisbon in spring'),
    access: 'link',
    moments: [
      { headline: 'Lift off for Lisbon', localDateTime: PAST, arrivalText: 'We are off' },
      { headline: 'Ana’s birthday dinner', localDateTime: SOON },
    ],
  });

  await page.goto(`/app/decks/${deck.id}`);
  await page
    .getByRole('region', { name: 'Moments' })
    .getByRole('button', { name: /Lift off for Lisbon/ })
    .click();
  await page.getByRole('button', { name: 'Make it a memory' }).click();
  const memory = page.getByRole('region', { name: 'After the day' });
  await memory.getByLabel('Note').fill('Pastéis at Belém before the tram.');
  await memory
    .getByLabel('Add a photo from the day by its address')
    .fill('https://images.example.com/belem.jpg');
  await memory.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(memory.getByRole('button', { name: /Photo 1 from the day/ })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'All changes saved' })).toBeVisible();
  await expectNoSeriousA11yIssues(page);

  const saved = (await owner.deck(deck.id)) as unknown as {
    events: { headline: string; memory?: { note?: string; images: unknown[] } }[];
  };
  const lift = saved.events.find((e) => e.headline === 'Lift off for Lisbon');
  expect(lift?.memory).toMatchObject({ note: 'Pastéis at Belém before the tram.' });
  expect(lift?.memory?.images).toHaveLength(1);

  // Visitors see it after the upcoming moment, as a memory.
  const visitor = await page
    .context()
    .browser()
    ?.newPage({ baseURL: new URL(page.url()).origin });
  if (!visitor) throw new Error('no browser');
  await visitor.goto(`/d/${deck.id}`);
  const shown = visitor.locator('.dm-moment[data-state="memory"]');
  await expect(shown).toHaveCount(1);
  await expect(shown.locator('.dm-ago')).toHaveText(/ago$/);
  await expect(shown.locator('.dm-note')).toHaveText('Pastéis at Belém before the tram.');
  await expect(visitor.locator('.dm-moment').first()).toHaveAttribute('data-state', 'counting');
  await visitor.close();

  // And back to a moment.
  // With photos in the album, it asks first.
  await memory.getByRole('button', { name: 'No longer a memory' }).click();
  await memory.getByRole('button', { name: 'Keep it' }).click();
  await expect(memory.getByRole('button', { name: /Photo 1 from the day/ })).toBeVisible();
  await memory.getByRole('button', { name: 'No longer a memory' }).click();
  await memory.getByRole('button', { name: 'Drop the memory' }).click();
  await expect(page.getByRole('button', { name: 'Make it a memory' })).toBeVisible();
});

test('the memory panel fits a phone', async ({ page, owner }) => {
  const deck = await owner.createDeck({
    name: unique('Moving day'),
    moments: [{ headline: 'New keys', localDateTime: PAST }],
  });
  await owner.updateEvent(deck.id, deck.events[0]?.id ?? '', {
    memory: { note: 'Boxes everywhere', images: [] },
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'After the day Shown as a memory' }).click();
  const memory = page.getByRole('region', { name: 'After the day' });
  await expect(memory.getByLabel('Note')).toHaveValue('Boxes everywhere');
  const box = await memory.boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(375);
  for (const button of await memory.getByRole('button').all()) {
    const size = await button.boundingBox();
    if (size) expect(size.height).toBeGreaterThanOrEqual(44);
  }
  // Nothing scrolls sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('a finished deck shows memories, goes to the Archive with its link closed, and comes back', async ({
  page,
  owner,
}) => {
  const name = unique('Ida’s 30th');
  const deck = await owner.createDeck({
    name,
    access: 'link',
    moments: [{ headline: 'The party', localDateTime: PAST }],
  });

  await page.goto('/app');
  await page.getByRole('button', { name: `More actions for ${name}` }).click();
  await page.getByRole('button', { name: 'Deck settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Deck settings' });
  await dialog.getByLabel(/Show as memories/).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: `More actions for ${name}` }).click();
  await page.getByRole('button', { name: 'Deck settings' }).click();
  await expect(dialog.getByLabel(/Show as memories/)).toBeChecked();
  await dialog.getByLabel('Keep its link working').uncheck();
  await dialog.getByRole('button', { name: 'Archive this deck' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name })).toBeHidden();

  // Closed to visitors, open to its owner.
  const res = await page.request.fetch(`/d/${deck.id}`, { headers: { cookie: '' } });
  expect(res.status()).toBe(404);

  await page.getByRole('link', { name: /^Archive/ }).click();
  await expect(page.getByRole('heading', { name: 'Archive', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expectNoSeriousA11yIssues(page);
  await page.getByRole('button', { name: `Bring back ${name}` }).click();
  await expect(page.getByRole('heading', { name })).toBeHidden();
  await page.getByRole('link', { name: '← Your decks' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
});

test('a year in review gathers the year’s memories into a new private deck', async ({
  page,
  owner,
}) => {
  const deck = await owner.createDeck({
    name: unique('Autumn'),
    moments: [{ headline: 'Harvest supper', localDateTime: '2024-09-21T18:00' }],
  });
  await owner.updateEvent(deck.id, deck.events[0]?.id ?? '', {
    memory: { note: 'Apples', images: [] },
  });
  await page.clock.setFixedTime(new Date('2026-12-05T12:00:00Z'));
  await page.goto('/app/archive');
  // Every year with memories is offered, with how many it has.
  await page.getByLabel('Year', { exact: true }).selectOption({ label: '2024, 1 memory' });
  await page.getByRole('button', { name: 'Make the deck' }).click();
  await expect(page.locator('.editor-title .name')).toHaveText('2024 in memories');
  await expect(
    page.getByRole('region', { name: 'Moments' }).getByRole('button', { name: /Harvest supper/ }),
  ).toBeVisible();
});

test('a deck left open across midnight loads again for the new day', async ({ page, owner }) => {
  const deck = await owner.createDeck({
    name: unique('Night owls'),
    access: 'link',
    moments: [{ headline: 'Dawn swim', localDateTime: '2031-07-01T05:00' }],
  });
  await page.clock.install();
  await page.goto(`/d/${deck.id}`);
  await expect(page.getByRole('heading', { name: 'Dawn swim' })).toBeVisible();
  await page.evaluate(() => ((window as unknown as { stale?: boolean }).stale = true));
  const freshUntil = Number(
    await page.locator('[data-daymark-deck]').getAttribute('data-fresh-until'),
  );
  const pageNow = await page.evaluate(() => Date.now());
  // Midnight passes; an hour later, with no one touching the deck, the page loads again.
  await page.clock.fastForward(freshUntil - pageNow + 1000);
  await expect.poll(() => page.evaluate(() => 'stale' in window)).toBe(true);
  const reloaded = page.waitForEvent('load');
  await page.clock.fastForward('01:01:00');
  await reloaded;
  expect(await page.evaluate(() => 'stale' in window)).toBe(false);
  await expect(page.getByRole('heading', { name: 'Dawn swim' })).toBeVisible();
});

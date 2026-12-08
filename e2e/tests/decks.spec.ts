// Making decks and moments in the editor, and reordering them with a real mouse.
import { expect, test, unique } from '../support/fixtures';
import { mouseDrag } from '../support/mouse';

test('create a deck and its moments in the editor', async ({ page, owner }) => {
  const name = unique('Summer at the lake');
  await page.goto('/app');
  await page.getByRole('button', { name: 'New deck', exact: true }).click();
  await page.getByLabel('What is it for?').fill(name);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await expect(page.locator('.editor-title .name')).toHaveText(name);

  const moments = [
    { headline: 'Ferry to the island', date: '2031-06-20', time: '09:30' },
    { headline: 'Midsummer supper', date: '2031-06-24', time: '19:00' },
  ];
  const list = page.getByRole('region', { name: 'Moments' }).getByRole('listitem');
  for (const [i, moment] of moments.entries()) {
    await page.getByRole('button', { name: 'Add a moment' }).first().click();
    // The new moment's form replaces the last one once the server made it.
    await expect(list).toHaveCount(i + 1);
    await expect(page.getByLabel('Headline')).toHaveValue('Something to look forward to');
    await page.getByLabel('Headline').fill(moment.headline);
    await page.getByLabel('Date', { exact: true }).fill(moment.date);
    await page.getByLabel('Time', { exact: true }).fill(moment.time);
    await page.getByLabel('Time zone').selectOption('Europe/Stockholm');
    await expect(page.getByRole('status').filter({ hasText: 'All changes saved' })).toBeVisible();
  }

  await expect(list).toHaveText([/Ferry to the island/, /Midsummer supper/]);

  // What the server kept: the wall-clock time and its zone, not an instant.
  const deck = (await owner.decks()).find((d) => d.name === name);
  expect(deck).toBeDefined();
  const saved = await owner.deck(deck?.id ?? '');
  expect(saved.events).toMatchObject([
    {
      headline: 'Ferry to the island',
      localDateTime: '2031-06-20T09:30',
      timeZone: 'Europe/Stockholm',
    },
    {
      headline: 'Midsummer supper',
      localDateTime: '2031-06-24T19:00',
      timeZone: 'Europe/Stockholm',
    },
  ]);
});

test('reorder moments in the editor with a real mouse drag', async ({ page, owner }) => {
  const deck = await owner.createDeck({
    name: unique('Autumn letters'),
    order: 'manual',
    moments: [
      { headline: 'First frost', localDateTime: '2031-10-01T08:00' },
      { headline: 'Harvest fair', localDateTime: '2031-10-12T10:00' },
      { headline: 'Lantern walk', localDateTime: '2031-10-31T18:00' },
    ],
  });
  await page.goto(`/app/decks/${deck.id}`);
  const rows = page.getByRole('region', { name: 'Moments' }).getByRole('listitem');
  await expect(rows).toHaveText([/First frost/, /Harvest fair/, /Lantern walk/]);

  await mouseDrag(
    page,
    rows.filter({ hasText: 'Lantern walk' }),
    rows.filter({ hasText: 'First frost' }),
  );
  await expect(rows).toHaveText([/Lantern walk/, /First frost/, /Harvest fair/]);

  // The new order is saved: a reload shows it, and so does the public order.
  await expect
    .poll(async () => (await owner.deck(deck.id)).events.map((e) => e.headline))
    .toEqual(['Lantern walk', 'First frost', 'Harvest fair']);
  await page.reload();
  await expect(rows).toHaveText([/Lantern walk/, /First frost/, /Harvest fair/]);
});

test('reorder deck cards in arrange mode with a real mouse drag', async ({ page, owner }) => {
  const names = [unique('Card one'), unique('Card two'), unique('Card three')];
  for (const name of names) {
    await owner.createDeck({
      name,
      moments: [{ headline: name, localDateTime: '2031-03-01T12:00' }],
    });
  }
  // Other tests' decks share this server: room for every card, so both ends of the drag show.
  await page.setViewportSize({ width: 1280, height: 2400 });
  await page.goto('/app');
  await page.getByRole('button', { name: 'Arrange' }).click();
  const cards = page.locator('article.card');
  const card = (name: string) => cards.filter({ has: page.getByRole('heading', { name }) });
  const order = async () => {
    const all = await cards.locator('h2').allTextContents();
    return all.filter((n) => names.includes(n));
  };
  expect(await order()).toEqual(names);

  await mouseDrag(page, card(names[2] ?? ''), card(names[0] ?? ''));
  await expect.poll(order).toEqual([names[2], names[0], names[1]]);

  await page.getByRole('button', { name: 'Done' }).click();
  await page.reload();
  await expect.poll(order).toEqual([names[2], names[0], names[1]]);
});

test('typing right after “Add a moment” never lands in the last moment', async ({
  page,
  owner,
}) => {
  const deck = await owner.createDeck({
    name: unique('Slow line'),
    moments: [{ headline: 'Harbour lights', localDateTime: '2031-02-01T18:00' }],
  });
  await page.goto(`/app/decks/${deck.id}`);
  await expect(page.getByLabel('Headline')).toHaveValue('Harbour lights');

  // Hold the server's answer, as a slow line would.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/decks/${deck.id}/events`, async (route) => {
    if (route.request().method() === 'POST') await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Add a moment' }).first().click();
  await expect(page.getByRole('status').filter({ hasText: 'Adding a moment…' })).toBeVisible();
  await expect(page.getByLabel('Headline')).toHaveCount(0);
  await page.keyboard.type('lost words');
  release();

  await expect(page.getByLabel('Headline')).toHaveValue('Something to look forward to');
  const saved = await owner.deck(deck.id);
  expect(saved.events.map((e) => e.headline)).toEqual([
    'Harbour lights',
    'Something to look forward to',
  ]);
});

test('the management app keeps to its content policy', async ({ page, owner }) => {
  const deck = await owner.createDeck({
    name: unique('Policy'),
    moments: [{ headline: 'Picnic', localDateTime: '2031-06-01T12:00' }],
  });
  const refused: string[] = [];
  page.on('console', (message) => {
    if (message.text().startsWith('CSP:')) refused.push(message.text());
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.log(`CSP: ${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  for (const path of ['/app/', `/app/decks/${deck.id}`, '/app/account', '/app/settings']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
  }
  expect(refused).toEqual([]);
});

// The day itself (M34): a programme edited next to its moment, then on the day the deck shows it
// in the countdown's place, with “now” and “next” moving on as the day goes.
import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';
import { keptOffline } from '../support/offline';

/**
 * A zone where it is about noon right now, so the test's day never crosses midnight: `Etc/GMT-N`
 * is N hours ahead of UTC. Returns the zone and its date and hour now.
 */
function noonZone(now = new Date()) {
  const offset = Math.min(14, Math.max(-12, 12 - now.getUTCHours()));
  const zone = offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${String(Math.abs(offset))}`;
  const local = new Date(now.getTime() + offset * 3_600_000).toISOString();
  return { zone, date: local.slice(0, 10), hour: Number(local.slice(11, 13)) };
}
const hh = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

test('add a programme to a moment in the editor', async ({ page, owner }) => {
  const deck = await owner.createDeck({
    name: unique('Linden summer'),
    moments: [{ headline: 'Mira and Jonas say yes', localDateTime: '2031-06-14T14:00' }],
  });
  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Add a programme' }).click();
  // The new item's title takes the focus.
  await expect(page.getByLabel('Item 1: What happens')).toBeFocused();
  await page.keyboard.type('Ceremony');
  await page.getByLabel('Item 1: Where (optional)').fill('Linden Chapel');
  await page.getByLabel('Item 1: Remind people a quarter of an hour before').check();
  await page.getByRole('button', { name: 'Add an item' }).click();
  await page.getByLabel('Item 2: What happens').fill('Dinner under the lindens');
  await page.getByLabel('Item 2: Time').fill('17:30');
  await page.getByLabel('Show the programme from').fill('10:00');
  await expect(page.getByRole('status').filter({ hasText: 'All changes saved' })).toBeVisible();
  await expect
    .poll(async () => (await owner.deck(deck.id)).events[0])
    .toMatchObject({
      programme: {
        from: '10:00',
        items: [
          { time: '14:00', title: 'Ceremony', place: 'Linden Chapel', remind: true },
          { time: '17:30', title: 'Dinner under the lindens' },
        ],
      },
    });

  await page.getByRole('button', { name: 'Remove Ceremony' }).click();
  await expect
    .poll(async () => (await owner.deck(deck.id)).events[0])
    .toMatchObject({ programme: { items: [{ title: 'Dinner under the lindens' }] } });
});

test('on the day the deck shows the programme, now and next', async ({
  owner,
  browser,
  daymark,
}) => {
  const { zone, date, hour } = noonZone();
  const deck = await owner.createDeck({
    name: unique('Linden summer'),
    access: 'link',
    moments: [
      {
        headline: 'Mira and Jonas say yes',
        localDateTime: `${date}T${hh(hour - 2)}`,
        timeZone: zone,
      },
    ],
  });
  const [moment] = deck.events;
  await owner.updateEvent(deck.id, moment?.id ?? '', {
    programme: {
      items: [
        { id: 'p1', time: hh(hour - 1), title: 'Ceremony', place: 'Linden Chapel' },
        { id: 'p2', time: hh(hour + 2), title: 'Dinner under the lindens' },
        { id: 'p0', time: hh(hour - 2), title: 'Guests arrive' },
      ],
    },
  });

  const context = await browser.newContext({ baseURL: daymark.url });
  const guest = await context.newPage();
  await guest.clock.install();
  await guest.goto(`/d/${deck.id}`);
  const section = guest.locator('section.dm-moment');
  await expect(section).toHaveAttribute('data-state', 'day');
  const items = guest.getByRole('list', { name: /What happens today/ }).getByRole('listitem');
  // In time order, whatever order they were typed in.
  await expect(items).toHaveText([/Guests arrive/, /Ceremony/, /Dinner under the lindens/]);
  await expect(items.nth(0)).toHaveClass(/is-past/);
  await expect(items.nth(1)).toHaveClass(/is-now/);
  await expect(items.nth(1)).toContainText('Now');
  await expect(items.nth(2)).toContainText(/Next · in [12] h/);
  // The countdown is gone for the day.
  await expect(guest.locator('.dm-counting')).toBeHidden();
  // Faded past items still read.
  await expectNoSeriousA11yIssues(guest);

  // Two hours on, dinner is what's happening; nothing is next.
  await guest.clock.fastForward('02:00:00');
  await expect(items.nth(2)).toHaveClass(/is-now/);
  await expect(items.nth(1)).toHaveClass(/is-past/);
  await expect(items.nth(2)).toContainText('Now');
  await context.close();
});

test('offline, a kept deck still moves its programme on', async ({
  owner,
  browser,
  browserName,
  daymark,
}) => {
  test.skip(
    browserName !== 'chromium',
    'Playwright takes only Chromium offline with a service worker',
  );
  const { zone, date, hour } = noonZone();
  const deck = await owner.createDeck({
    name: unique('Linden summer'),
    access: 'link',
    moments: [
      {
        headline: 'Mira and Jonas say yes',
        localDateTime: `${date}T${hh(hour - 2)}`,
        timeZone: zone,
      },
    ],
  });
  await owner.updateEvent(deck.id, deck.events[0]?.id ?? '', {
    programme: {
      items: [
        { id: 'p1', time: hh(hour - 1), title: 'Ceremony' },
        { id: 'p2', time: hh(hour + 2), title: 'Dinner under the lindens' },
        { id: 'p3', time: hh(hour + 4), title: 'Dancing' },
      ],
    },
  });

  const context = await browser.newContext({
    baseURL: daymark.url,
    viewport: { width: 390, height: 844 },
  });
  const guest = await context.newPage();
  await guest.clock.install();
  await guest.goto(`/d/${deck.id}`);
  await keptOffline(guest);
  await context.setOffline(true);
  await guest.reload();

  const items = guest.getByRole('list', { name: /What happens today/ }).getByRole('listitem');
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toHaveClass(/is-now/);
  await expect(items.nth(1)).toHaveClass(/is-next/);

  await guest.clock.fastForward('02:00:00');
  await expect(items.nth(0)).toHaveClass(/is-past/);
  await expect(items.nth(1)).toHaveClass(/is-now/);
  await expect(items.nth(2)).toHaveClass(/is-next/);
  await expect(items.nth(2)).toBeVisible();
  await context.close();
});

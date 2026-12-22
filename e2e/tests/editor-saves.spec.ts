// What the management app does when something goes wrong on the way: a save whose answer is lost
// (M23), more photographs than fit, a print refused at the last moment (M37), and a screen whose
// code can't be loaded.
import { expect, test, unique } from '../support/fixtures';
import { landscapePng } from '../support/images';
import { mouseDrag } from '../support/mouse';

const PAST = '2025-10-25T08:00';
const SOON = '2031-06-12T19:30';

test('a save whose answer is lost isn’t taken for someone else’s change', async ({
  page,
  owner,
}) => {
  const deck = await owner.createDeck({
    name: unique('Harbour'),
    moments: [{ headline: 'Harbour day', localDateTime: SOON }],
  });
  await page.goto(`/app/decks/${deck.id}`);
  await expect(page.getByLabel('Headline')).toHaveValue('Harbour day');

  // The server saves it, and the connection drops before the answer arrives.
  let lost = 0;
  await page.route(`**/api/decks/${deck.id}/events/*`, async (route) => {
    if (route.request().method() !== 'PATCH' || lost > 0) return route.continue();
    lost += 1;
    await route.fetch();
    await route.abort('connectionreset');
  });
  await page.getByLabel('Headline').fill('Harbour day with Mia');
  await expect(page.getByText('Couldn’t save. Check your connection.')).toBeVisible();
  expect(lost).toBe(1);

  await page.getByLabel('Headline').fill('Harbour day with Mia and Ben');
  await expect(page.getByRole('status').filter({ hasText: 'All changes saved' })).toBeVisible();
  await expect(page.getByText('Someone else changed this moment')).toHaveCount(0);
  expect((await owner.deck(deck.id)).events[0]?.headline).toBe('Harbour day with Mia and Ben');
});

test('photos past what a memory holds are named, and the album is put in order', async ({
  page,
  owner,
}) => {
  const deck = await owner.createDeck({
    name: unique('Moving day'),
    moments: [{ headline: 'New keys', localDateTime: PAST }],
  });
  const address = (n: number) => `https://images.example.com/${String(n)}.jpg`;
  await owner.updateEvent(deck.id, deck.events[0]?.id ?? '', {
    memory: {
      images: Array.from({ length: 39 }, (_, i) => ({
        source: { kind: 'url', url: address(i + 1) },
        alt: `Box ${String(i + 1)}`,
      })),
    },
  });
  await page.goto(`/app/decks/${deck.id}`);
  const memory = page.getByRole('region', { name: 'After the day' });
  const buffer = await landscapePng();
  const choosing = page.waitForEvent('filechooser');
  await memory.getByRole('button', { name: 'Add photos' }).click();
  await (
    await choosing
  ).setFiles(
    ['hall.png', 'attic.png', 'cellar.png'].map((name) => ({
      name,
      mimeType: 'image/png',
      buffer,
    })),
  );
  await expect(memory.getByRole('alert')).toHaveText(
    'A memory holds at most 40 photos. Left out: attic.png and cellar.png.',
  );
  await expect(memory.getByText('40 of 40')).toBeVisible();

  // Two presses in a row move the same photo two places: focus goes with it, a save later too.
  const first = memory.getByRole('button', { name: 'Remove photo 1 from the day' });
  await memory.getByRole('button', { name: 'Remove photo 3 from the day' }).focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(first).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: 'All changes saved' })).toBeVisible();
  const order = async () => {
    const saved = (await owner.deck(deck.id)) as unknown as {
      events: { memory?: { images: { alt?: string }[] } }[];
    };
    return saved.events[0]?.memory?.images.slice(0, 3).map((i) => i.alt);
  };
  await expect.poll(order).toEqual(['Box 3', 'Box 1', 'Box 2']);
  await expect(first).toBeFocused();

  // And with the mouse.
  await mouseDrag(
    page,
    memory.getByRole('button', { name: /^Photo 3 from the day: Box 2\./ }),
    memory.getByRole('button', { name: /^Photo 1 from the day: Box 3\./ }),
  );
  await expect.poll(order).toEqual(['Box 2', 'Box 3', 'Box 1']);
});

test('a print refused at the last moment says why instead of saving the refusal', async ({
  page,
  owner,
}) => {
  const deck = await owner.createDeck({
    name: unique('Poster'),
    moments: [{ headline: 'Lake swim', localDateTime: SOON }],
  });
  await page.goto('/app/');
  await page.getByRole('button', { name: `More actions for ${deck.name}` }).click();
  await page.getByRole('button', { name: 'Print' }).click();
  const dialog = page.getByRole('dialog', { name: 'Print' });
  await expect(dialog.getByRole('img', { name: /Preview of the first page/ })).toBeVisible();
  await page.route('**/print.pdf*', (route) =>
    route.fulfill({ status: 409, json: { error: 'This moment is no longer in the deck.' } }),
  );
  await dialog.getByRole('button', { name: 'Download PDF' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('This moment is no longer in the deck.');
});

test('a screen whose code is gone offers a reload instead of a blank page', async ({
  page,
  owner,
}) => {
  // Signs the page in.
  await owner.decks();
  await page.route(/\/assets\/Account[^/]*\.js/, (route) => route.fulfill({ status: 404 }));
  await page.goto('/app/account');
  await expect(page.getByRole('alert')).toContainText('This page couldn’t be shown.');
  await page.unroute(/\/assets\/Account[^/]*\.js/);
  await page.getByRole('button', { name: 'Reload the page' }).click();
  await expect(page.getByRole('heading', { name: 'Your account', level: 1 })).toBeVisible();
});

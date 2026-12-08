// Exporting a deck and importing it back.
import { expect, test, unique } from '../support/fixtures';
import { landscapePng } from '../support/images';

test('export a deck, delete it, and import it back', async ({ page, owner }, testInfo) => {
  const name = unique('Northern lights trip');
  const deck = await owner.createDeck({
    name,
    access: 'link',
    moments: [
      { headline: 'Night train north', localDateTime: '2031-02-10T21:15', timeZone: 'Europe/Oslo' },
      { headline: 'Aurora watch', localDateTime: '2031-02-12T23:00', timeZone: 'Europe/Oslo' },
    ],
  });
  // A photograph too, so the archive carries an image file and not only JSON.
  const source = await owner.uploadImage('sky.png', 'image/png', await landscapePng());
  await owner.updateEvent(deck.id, deck.events[0]?.id ?? '', {
    images: [{ source, alt: 'A green sky over snow' }],
  });

  await page.goto('/app');
  const card = () =>
    page.locator('article.card').filter({ has: page.getByRole('heading', { name }) });
  await card()
    .getByRole('button', { name: `More actions for ${name}` })
    .click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
  const archive = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(archive);

  await card()
    .getByRole('button', { name: `More actions for ${name}` })
    .click();
  await page.getByRole('button', { name: 'Deck settings' }).click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('button', { name: 'Delete deck' }).click();
  await settings.getByRole('button', { name: 'Delete for good' }).click();
  await expect(card()).toHaveCount(0);
  expect((await owner.decks()).some((d) => d.id === deck.id)).toBe(false);

  // Import (M39) opens a dialog for calendars and birthdays; a deck's .zip still goes in there.
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('dialog').getByRole('button', { name: 'Choose a file' }).click();
  await (await chooser).setFiles(archive);
  // It keeps its access; the short link doesn't travel, since the name may be taken here.
  await expect(page.getByText(`${name} is imported: it has no short link yet.`)).toBeVisible();
  await expect(card()).toHaveCount(1);

  const back = (await owner.decks()).find((d) => d.name === name);
  expect(back?.access).toBe('link');
  const full = (await owner.deck(back?.id ?? '')) as unknown as {
    events: {
      headline: string;
      localDateTime: string;
      timeZone: string;
      images: { alt?: string }[];
    }[];
  };
  expect(full.events).toMatchObject([
    {
      headline: 'Night train north',
      localDateTime: '2031-02-10T21:15',
      timeZone: 'Europe/Oslo',
      images: [{ alt: 'A green sky over snow' }],
    },
    { headline: 'Aurora watch', localDateTime: '2031-02-12T23:00', timeZone: 'Europe/Oslo' },
  ]);
});

import { expect, test, unique } from '../support/fixtures';
import { landscapePng } from '../support/images';

// M44: a deck's own photographs, added in Deck settings, behind every moment without its own.
test('adds the deck’s own photographs in its settings, shown behind its moments', async ({
  page,
  owner,
}) => {
  const deck = await owner.createDeck({
    name: unique('Fjord winter'),
    access: 'link',
    moments: [
      { headline: 'Birthday lunch', localDateTime: '2031-01-10T12:00' },
      { headline: 'First snow weekend', localDateTime: '2031-02-10T12:00' },
    ],
  });
  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Deck settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Deck settings' });
  const section = dialog.getByRole('region', { name: 'Photographs' });
  await expect(section.getByText(/^None yet/)).toBeVisible();

  const chooser = page.waitForEvent('filechooser');
  await section.getByRole('button', { name: 'Upload photographs' }).click();
  await (
    await chooser
  ).setFiles([
    { name: 'one.png', mimeType: 'image/png', buffer: await landscapePng() },
    { name: 'two.png', mimeType: 'image/png', buffer: await landscapePng() },
  ]);
  await expect(section.getByRole('button', { name: /^Photograph \d+.*Edit details$/ })).toHaveCount(
    2,
  );
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  await expect
    .poll(async () => {
      const saved = (await owner.deck(deck.id)) as unknown as {
        images?: { source: { kind: string } }[];
      };
      return saved.images?.map((i) => i.source.kind);
    })
    .toEqual(['upload', 'upload']);
  // The moment without photographs of its own says what shows behind it.
  await expect(
    page.getByText('None of its own: the deck’s photographs show behind it.'),
  ).toBeVisible();

  // Visitors see one slideshow behind the moments, not one per moment.
  await page.goto(`/d/${deck.id}`);
  await expect(page.locator('[data-backdrop] [data-deck-photos] .dm-slide')).toHaveCount(2);
  await expect(page.locator('[data-track] .dm-slide')).toHaveCount(0);
  await expect(page.locator('[data-backdrop] .dm-slide.is-active')).toHaveCount(1);
});

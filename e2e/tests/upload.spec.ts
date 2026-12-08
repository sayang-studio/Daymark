// Uploading photographs through the file chooser.
import { expect, test, unique } from '../support/fixtures';
import { inspect, landscapePng, portraitJpegWithExif } from '../support/images';

test('upload photographs through the file chooser, upright', async ({ page, owner }) => {
  const deck = await owner.createDeck({
    name: unique('Grandmother’s ninetieth'),
    moments: [{ headline: 'The garden party', localDateTime: '2031-08-09T14:00' }],
  });
  await page.goto(`/app/decks/${deck.id}`);

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload photographs' }).click();
  const fileChooser = await chooser;
  expect(fileChooser.isMultiple()).toBe(true);
  await fileChooser.setFiles([
    { name: 'upright.jpg', mimeType: 'image/jpeg', buffer: await portraitJpegWithExif() },
    { name: 'wide.png', mimeType: 'image/png', buffer: await landscapePng() },
  ]);

  const photos = page.getByRole('button', { name: /^Photograph \d+.*Edit details$/ });
  await expect(photos).toHaveCount(2);
  await expect(page.getByRole('status').filter({ hasText: 'All changes saved' })).toBeVisible();

  // The server turned the phone's picture upright and dropped the orientation tag.
  const src = await photos.first().locator('img').getAttribute('src');
  expect(src).toMatch(/^\/media\//);
  const served = await page.request.get(src ?? '');
  expect(served.ok()).toBe(true);
  const right = await inspect(await served.body(), 0.85, 0.5);
  expect(right.height).toBeGreaterThan(right.width);
  expect(right.orientation ?? 1).toBe(1);
  expect(right.r).toBeGreaterThan(150);
  expect(right.b).toBeLessThan(100);
  const left = await inspect(await served.body(), 0.15, 0.5);
  expect(left.b).toBeGreaterThan(150);

  // And the browser shows it portrait, too.
  await expect
    .poll(() =>
      photos
        .first()
        .locator('img')
        .evaluate((img: HTMLImageElement) => img.naturalHeight > img.naturalWidth),
    )
    .toBe(true);

  // Both are kept on the moment, as uploads.
  await expect
    .poll(async () => {
      const saved = (await owner.deck(deck.id)) as unknown as {
        events: { images: { source: { kind: string } }[] }[];
      };
      return saved.events[0]?.images.map((i) => i.source.kind);
    })
    .toEqual(['upload', 'upload']);
});

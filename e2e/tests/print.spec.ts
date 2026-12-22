// M37: the print kit. The owner opens Print from Share and access, sees a preview of the first
// page, and downloads a poster, place cards and an advent calendar's doors as PDFs.
import { readFile } from 'node:fs/promises';

import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';

test('the owner previews and downloads each print', async ({ page, owner, browserName }, info) => {
  const name = unique('Advent at the cabin');
  const deck = await owner.createDeck({
    name,
    access: 'link',
    moments: [
      { headline: 'Arriving at the cabin', localDateTime: '2031-12-20T15:00' },
      {
        headline: 'A secret sledge',
        localDateTime: '2031-12-24T10:00',
        timeZone: 'Europe/Oslo',
        reveal: { localDateTime: '2031-12-24T07:00', timeZone: 'Europe/Oslo' },
      },
    ],
  });
  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Share and access' })
    .getByRole('button', { name: 'Print…' })
    .click();

  const dialog = page.getByRole('dialog', { name: 'Print' });
  await expect(dialog.getByRole('button', { name: 'Poster' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const preview = dialog.getByRole('img', { name: /Preview of the first page: Poster, A4/ });
  await expect(preview).toBeVisible();
  await expect
    .poll(() => preview.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
    .toBeGreaterThan(0);
  if (browserName !== 'firefox') await expectNoSeriousA11yIssues(page);

  const download = async (file: RegExp) => {
    const downloading = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download PDF' }).click();
    const got = await downloading;
    expect(got.suggestedFilename()).toMatch(file);
    const path = info.outputPath(got.suggestedFilename());
    await got.saveAs(path);
    expect((await readFile(path)).subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
  };

  await dialog.getByLabel('Moment').selectOption({ label: 'A secret sledge' });
  await dialog.getByRole('button', { name: 'A3' }).click();
  await dialog.getByLabel('Add the days left').check();
  await expect(dialog.getByRole('img', { name: /Poster, A3/ })).toBeVisible();
  await download(/-poster\.pdf$/);

  await dialog.getByRole('button', { name: 'Place cards' }).click();
  await expect(dialog.getByLabel('Add the days left')).toHaveCount(0);
  await expect(dialog.getByRole('img', { name: /Place cards/ })).toBeVisible();
  await download(/-cards\.pdf$/);

  await dialog.getByRole('button', { name: 'Advent doors' }).click();
  await expect(dialog.getByRole('img', { name: /Advent doors/ })).toBeVisible();
  await download(/-advent\.pdf$/);
});

test('advent doors are offered only for a deck with surprises', async ({ page, owner }) => {
  const deck = await owner.createDeck({
    name: unique('Summer'),
    moments: [{ headline: 'Lake swim', localDateTime: '2031-07-01T12:00' }],
  });
  await page.goto('/app/');
  await page.getByRole('button', { name: `More actions for ${deck.name}` }).click();
  await page.getByRole('button', { name: 'Print' }).click();
  const dialog = page.getByRole('dialog', { name: 'Print' });
  await expect(dialog.getByRole('button', { name: 'Place cards' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Advent doors' })).toHaveCount(0);
});

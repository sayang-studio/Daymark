// The image library: admins keep collections, owners pick from them.
import type { APIRequestContext } from '@playwright/test';

import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';
import { landscapePng } from '../support/images';
import { mouseDrag } from '../support/mouse';

type Collection = { id: string; name: string; coverId: string | null; count: number };
type Picture = { id: string; alt?: string; collectionId: string; collection: string };

async function makeCollection(request: APIRequestContext, origin: string, name: string) {
  const res = await request.post('/api/library/collections', {
    headers: { origin },
    data: { name },
  });
  expect(res.status()).toBe(201);
  return (await res.json()) as Collection;
}

async function addPicture(request: APIRequestContext, origin: string, to: string, alt: string) {
  const res = await request.post('/api/library', {
    headers: { origin },
    multipart: {
      file: { name: 'p.png', mimeType: 'image/png', buffer: await landscapePng() },
      collectionId: to,
      alt,
    },
  });
  expect(res.status()).toBe(201);
  return (await res.json()) as Picture;
}

const pictures = async (request: APIRequestContext, collectionId: string) =>
  ((await (await request.get('/api/library')).json()) as Picture[])
    .filter((p) => p.collectionId === collectionId)
    .map((p) => p.alt);

test('admins rename, reorder, move and empty library collections', async ({
  page,
  owner,
  daymark,
}) => {
  void owner;
  const origin = daymark.url;
  const snow = await makeCollection(page.request, origin, unique('Snowfall'));
  const harbours = await makeCollection(page.request, origin, unique('Harbours'));
  for (const alt of [
    'Snow on a quiet street',
    'Fairy lights in the window',
    'A tree by the window',
  ])
    await addPicture(page.request, origin, snow.id, alt);
  await addPicture(page.request, origin, harbours.id, 'A harbour at dusk');

  await page.goto('/app/library');
  const snowSection = page.getByRole('region', { name: snow.name });
  await expect(snowSection.getByText('3 images')).toBeVisible();
  await expectNoSeriousA11yIssues(page);

  // Renaming carries the images along.
  const renamed = unique('First snow');
  await snowSection.getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('Name', { exact: true }).fill(renamed);
  await page.getByRole('button', { name: 'Save' }).click();
  const section = page.getByRole('region', { name: renamed });
  await expect(section.getByRole('heading', { name: renamed })).toBeVisible();
  await expect
    .poll(async () =>
      ((await (await page.request.get('/api/library')).json()) as Picture[])
        .filter((p) => p.collectionId === snow.id)
        .every((p) => p.collection === renamed),
    )
    .toBe(true);

  // Reorder with the keyboard, then by dragging.
  await section.getByRole('button', { name: /^Reorder A tree by the window/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect
    .poll(() => pictures(page.request, snow.id))
    .toEqual(['Snow on a quiet street', 'A tree by the window', 'Fairy lights in the window']);
  await expect(
    section.getByRole('button', { name: /^Reorder A tree by the window, 2 of 3/ }),
  ).toBeFocused();
  const cards = section.getByRole('listitem');
  await mouseDrag(page, cards.nth(2), cards.nth(0));
  await expect
    .poll(() => pictures(page.request, snow.id))
    .toEqual(['Fairy lights in the window', 'Snow on a quiet street', 'A tree by the window']);

  // Select two and move them with the combobox.
  await section.getByRole('checkbox', { name: 'Select Fairy lights in the window' }).check();
  await section.getByRole('checkbox', { name: 'Select A tree by the window' }).check();
  const bar = page.getByRole('group', { name: 'Selected images' });
  await expect(bar.getByText('2 selected')).toBeVisible();
  const combo = bar.getByRole('combobox', { name: 'Move to' });
  await combo.fill(harbours.name.slice(0, 6));
  await expect(page.getByRole('option', { name: new RegExp(harbours.name) })).toBeVisible();
  await expect(page.getByRole('option', { name: /^Create collection/ })).toBeVisible();
  await combo.press('Enter');
  await expect(combo).toHaveValue(harbours.name);
  await bar.getByRole('button', { name: 'Move', exact: true }).click();
  await expect
    .poll(() => pictures(page.request, harbours.id))
    .toEqual(['A harbour at dusk', 'Fairy lights in the window', 'A tree by the window']);
  await expect(bar).toBeHidden();

  // A cover from the image's menu.
  const harbourSection = page.getByRole('region', { name: harbours.name });
  await harbourSection.getByRole('button', { name: 'More for A tree by the window' }).click();
  await harbourSection.getByRole('button', { name: 'Use as the cover' }).click();
  await expect(harbourSection.getByText('Cover', { exact: true })).toBeVisible();

  // A collection with images goes only after they move.
  await section.getByRole('button', { name: `Delete ${renamed}` }).click();
  const dialog = page.getByRole('dialog', { name: `Delete ${renamed}?` });
  await expect(dialog.getByRole('button', { name: 'Move 1 image and delete' })).toBeDisabled();
  const target = dialog.getByRole('combobox', { name: 'Move its images to' });
  await target.click();
  await target.press('ArrowDown');
  await expect(dialog.getByRole('listbox')).toBeVisible();
  await target.fill(harbours.name);
  await target.press('Enter');
  await expectNoSeriousA11yIssues(page);
  await dialog.getByRole('button', { name: 'Move 1 image and delete' }).click();
  await expect(page.getByRole('region', { name: renamed })).toBeHidden();
  await expect.poll(() => pictures(page.request, harbours.id)).toHaveLength(4);

  // Put the shared server's library back as it was.
  const ids = ((await (await page.request.get('/api/library')).json()) as Picture[])
    .filter((p) => p.collectionId === harbours.id)
    .map((p) => p.id);
  await page.request.post('/api/library/delete', { headers: { origin }, data: { ids } });
  await page.request.delete(`/api/library/collections/${harbours.id}`, { headers: { origin } });
});

test('owners pick library images by collection or by searching', async ({
  page,
  owner,
  daymark,
}) => {
  const origin = daymark.url;
  const coast = await makeCollection(page.request, origin, unique('Coastlines'));
  await addPicture(page.request, origin, coast.id, 'Cliffs above a grey sea');
  await addPicture(page.request, origin, coast.id, 'A lighthouse at noon');
  const deck = await owner.createDeck({
    name: unique('Island weekend'),
    moments: [{ headline: 'The ferry', localDateTime: '2031-07-04T09:00' }],
  });
  await page.goto(`/app/decks/${deck.id}`);

  await page.getByRole('button', { name: 'Choose from the library' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose from the library' });
  await picker.getByRole('button', { name: new RegExp(coast.name) }).click();
  await expect(picker.getByRole('button', { name: /^Cliffs above a grey sea/ })).toBeVisible();
  await picker.getByRole('button', { name: 'All collections' }).click();

  await picker.getByRole('searchbox', { name: 'Search the library' }).fill('lighthouse');
  await expect(picker.getByText(/1 image matches/)).toBeVisible();
  await picker.getByRole('button', { name: /^A lighthouse at noon/ }).click();
  await expectNoSeriousA11yIssues(page);
  await picker.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(
    page.getByRole('button', { name: /^Photograph 1: A lighthouse at noon/ }),
  ).toBeVisible();

  const ids = ((await (await page.request.get('/api/library')).json()) as Picture[])
    .filter((p) => p.collectionId === coast.id)
    .map((p) => p.id);
  await page.request.post('/api/library/delete', { headers: { origin }, data: { ids } });
  await page.request.delete(`/api/library/collections/${coast.id}`, { headers: { origin } });
});

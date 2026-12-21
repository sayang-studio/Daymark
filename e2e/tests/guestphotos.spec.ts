// M33 Photos from guests: an admin allows them, the owner asks for them on a deck, a visitor
// signs in from the deck's “Add photos” and adds two from the file chooser, takes one back, and
// the owner approves the other in the editor, after which it shows on the deck. A server of its
// own: it changes instance settings and several people sign in.
import { test as base, expect, request } from '@playwright/test';

import { Api } from '../support/api';
import { expectNoSeriousA11yIssues } from '../support/axe';
import { landscapePng, portraitJpegWithExif } from '../support/images';
import { startDaymark, type Daymark } from '../support/server';

const test = base.extend<{ fresh: Daymark; ada: Api }>({
  fresh: async ({}, use) => {
    const daymark = await startDaymark();
    await use(daymark);
    await daymark.stop();
  },
  baseURL: async ({ fresh }, use) => use(fresh.url),
  ada: async ({ page, fresh }, use) => {
    const api = new Api(page.request, fresh.url);
    await api.signIn();
    await use(api);
  },
});

const MIA = { name: 'Mia Holm', email: 'mia@example.test', password: 'a fictional passphrase' };

/** Makes an account through an admin's invitation, which needs no mail (M35). */
async function makeAccount(ada: Api, fresh: Daymark, person: typeof MIA): Promise<void> {
  const { link } = await ada.invite(person.email);
  const token = new URL(link).pathname.split('/').pop() ?? '';
  const context = await request.newContext({ baseURL: fresh.url });
  const res = await context.post(`/api/invites/${token}`, {
    headers: { origin: fresh.url },
    data: person,
  });
  expect(res.ok(), await res.text()).toBe(true);
  await context.dispose();
}

test('a visitor adds photos to a moment and the owner approves one', async ({
  page,
  browser,
  browserName,
  fresh,
  ada,
}) => {
  await makeAccount(ada, fresh, MIA);
  const deck = await ada.createDeck({
    name: 'Mira turns 7',
    access: 'link',
    moments: [{ headline: 'Garden party', localDateTime: '2031-06-12T15:00' }],
  });

  // Ada, an admin, allows photos from guests, then asks for them on her deck.
  await page.goto('/app/settings/guests');
  const allow = page
    .getByRole('region', { name: 'Guests' })
    .getByRole('button', { name: 'Allow photos from guests' });
  await expect(allow).toHaveAttribute('aria-pressed', 'false');
  await allow.click();
  await expect(allow).toHaveAttribute('aria-pressed', 'true');
  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Deck settings' }).first().click();
  const settings = page.getByRole('dialog', { name: 'Deck settings' });
  await settings.getByRole('button', { name: 'Guests may add photos' }).click();
  await expect(settings.getByLabel('Every moment')).toBeChecked();
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings).toBeHidden();

  // Mia, not signed in, follows “Add photos” from the deck and is asked to sign in first.
  const visitor = await browser.newContext({ baseURL: fresh.url });
  const mia = await visitor.newPage();
  await mia.goto(`/d/${deck.id}`);
  await mia.getByRole('link', { name: 'Add photos' }).click();
  await expect(mia.getByRole('heading', { name: 'Sign in to add photos' })).toBeVisible();
  await mia.getByLabel('Email').fill(MIA.email);
  await mia.getByLabel('Password').fill(MIA.password);
  await mia.getByRole('button', { name: 'Sign in', exact: true }).click();

  // On the upload page she adds two photos with a line about them; both wait for the owner.
  await expect(mia.getByRole('heading', { name: 'Add your photos' })).toBeVisible();
  await expect(mia.getByText('Mira turns 7 · Garden party')).toBeVisible();
  await mia.getByLabel('A line about them (optional)').fill('The kite finally flew!');
  const chooser = mia.waitForEvent('filechooser');
  await mia.getByRole('button', { name: 'Choose photos' }).click();
  await (
    await chooser
  ).setFiles([
    { name: 'kite.jpg', mimeType: 'image/jpeg', buffer: await portraitJpegWithExif() },
    { name: 'cake.png', mimeType: 'image/png', buffer: await landscapePng() },
  ]);
  const mine = mia.getByRole('region', { name: 'Your photos' });
  await expect(mia.getByRole('status')).toHaveText('Your 2 photos are with the owner.');
  await expect(mine.getByText('Waiting for the owner')).toHaveCount(2);
  await expect(mia.getByText(/2 of 30 used on this deck/)).toBeVisible();
  // The list follows the form closely, with no empty stretch between them.
  const hint = await mia.getByText(/2 of 30 used on this deck/).boundingBox();
  const list = await mine.boundingBox();
  expect((list?.y ?? 0) - ((hint?.y ?? 0) + (hint?.height ?? 0))).toBeLessThan(100);
  // Axe crashes Firefox's page here, as on Settings (M38's Later); the other two browsers run it.
  if (browserName !== 'firefox') await expectNoSeriousA11yIssues(mia);

  // She takes one back.
  await mine.getByRole('button', { name: 'Delete “The kite finally flew!”' }).first().click();
  await expect(mia.getByRole('status')).toHaveText('Photo deleted.');
  await expect(mine.getByText('Waiting for the owner')).toHaveCount(1);

  // Ada approves the other in the editor; it joins the moment's photographs.
  await page.reload();
  await expect(page.getByText('1 waiting').first()).toBeVisible();
  const photos = page.getByRole('region', { name: 'Photos from guests' });
  await expect(photos.getByText('The kite finally flew!')).toBeVisible();
  // An edit typed just before approving isn't dropped by the photo joining the moment, nor sent
  // on the moment's old version while the editor reloads it: a slow reload (as on a busy CI
  // runner) once let the autosave go first and be refused as someone else's change.
  await page.route(`**/api/decks/${deck.id}`, async (route) => {
    if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.getByLabel('Headline').fill('Mira turns 7 at last');
  await photos.getByRole('button', { name: 'Approve the photo from Mia Holm' }).click();
  await expect(photos.getByText('Mia Holm · In the moment')).toBeVisible();
  await expect(page.getByLabel('Headline')).toHaveValue('Mira turns 7 at last');
  await expect(page.getByRole('status').filter({ hasText: 'All changes saved' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Headline')).toHaveValue('Mira turns 7 at last');

  // The deck shows it to everyone now, and Mia sees it as shown.
  const stranger = await browser.newContext({ baseURL: fresh.url });
  const anyone = await stranger.newPage();
  await anyone.goto(`/d/${deck.id}`);
  await expect(anyone.locator('.dm-slide img[src*="/media/uploads/"]')).toHaveCount(1);
  await mia.reload();
  await expect(mine.getByText('Shown in the deck')).toBeVisible();
  await expect(mine.getByRole('button', { name: /^Delete/ })).toHaveCount(0);

  await visitor.close();
  await stranger.close();
});

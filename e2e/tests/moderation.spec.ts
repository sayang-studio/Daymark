// Moderation (M38): a visitor signs in to report a deck, and an admin disables it from the queue;
// the owner still opens it in the management app and sees why. A server of its own: several
// people sign in, and sign-in is rate limited.
import { test as base, expect, request, type Cookie } from '@playwright/test';

import { Api } from '../support/api';
import { expectNoSeriousA11yIssues } from '../support/axe';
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
const SAM = { name: 'Sam Ortiz', email: 'sam@example.test', password: 'another made-up phrase' };

/** Makes an account through an admin's invitation, which needs no mail (M35). */
async function makeAccount(ada: Api, fresh: Daymark, person: typeof MIA): Promise<Cookie[]> {
  const { link } = await ada.invite(person.email);
  const token = new URL(link).pathname.split('/').pop() ?? '';
  const context = await request.newContext({ baseURL: fresh.url });
  const res = await context.post(`/api/invites/${token}`, {
    headers: { origin: fresh.url },
    data: person,
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { cookies } = await context.storageState();
  await context.dispose();
  return cookies;
}

test('a visitor reports a deck and an admin disables it', async ({
  page,
  browser,
  browserName,
  fresh,
  ada,
}) => {
  await makeAccount(ada, fresh, MIA);
  const samCookies = await makeAccount(ada, fresh, SAM);

  // Sam makes a deck and shares it by link.
  const samContext = await browser.newContext({ baseURL: fresh.url });
  await samContext.addCookies(samCookies);
  const sam = new Api(samContext.request, fresh.url);
  const deck = await sam.createDeck({
    name: 'Win a free cruise today',
    access: 'link',
    moments: [{ headline: 'Claim it now', localDateTime: '2031-06-12T19:30' }],
  });

  // Sign-in allows three tries in ten seconds from one address: Ada's and the two invitations
  // (which sign their person in) used them, so Mia's own sign-in waits for the window to pass.
  await new Promise((resolve) => setTimeout(resolve, 10_000));
  // Mia, not signed in, opens the deck and follows its report link to sign in.
  const visitor = await browser.newContext({ baseURL: fresh.url });
  const mia = await visitor.newPage();
  await mia.goto(`/d/${deck.id}`);
  await mia.getByRole('link', { name: 'Report this deck' }).click();
  await expect(mia.getByRole('heading', { name: 'Sign in to report' })).toBeVisible();
  await mia.getByLabel('Email').fill(MIA.email);
  await mia.getByLabel('Password').fill(MIA.password);
  await mia.getByRole('button', { name: 'Sign in', exact: true }).click();

  // The form, then thanks; a second visit says she reported it already.
  await expect(mia.getByRole('heading', { name: `Report “${deck.name}”` })).toBeVisible();
  await expectNoSeriousA11yIssues(mia);
  await mia.getByRole('button', { name: 'Send report' }).click();
  await expect(mia.getByRole('alert')).toHaveText('Choose what is wrong with it.');
  await mia.getByLabel('Spam or a scam').check();
  await mia.getByLabel('A note for the admin (optional)').fill('It asks for card details.');
  await mia.getByRole('button', { name: 'Send report' }).click();
  await expect(mia.getByRole('heading', { name: 'Thank you' })).toBeVisible();
  await mia.reload();
  await expect(mia.getByRole('heading', { name: 'You reported this deck already' })).toBeVisible();

  // Ada, an admin, sees it in the queue with Mia's note, and disables the deck.
  await page.goto('/app/settings/reports');
  const reports = page.getByRole('region', { name: /Reports/ });
  await expect(reports.getByText('1 open')).toBeVisible();
  await expect(reports.getByText('“It asks for card details.” — Mia Holm')).toBeVisible();
  // Firefox crashes inside axe on the settings page (m22's Later); the other two check it.
  if (browserName !== 'firefox') await expectNoSeriousA11yIssues(page);
  await reports.getByRole('button', { name: 'Disable the deck' }).click();
  await expect(reports.getByText('No open reports.')).toBeVisible();
  await expect(reports.getByText(deck.name)).toBeVisible();

  // Visitors get “not available”; Sam still opens it and is told why, never by whom.
  const gone = await mia.goto(`/d/${deck.id}`);
  expect(gone?.status()).toBe(404);
  const samPage = await samContext.newPage();
  await samPage.goto(`/app/decks/${deck.id}`);
  await samPage.getByRole('button', { name: 'Share', exact: true }).click();
  const held = samPage.getByRole('note');
  await expect(held).toContainText('An admin disabled this deck for visitors');
  await expect(held).not.toContainText('Mia');
  await expect(samPage.getByRole('button', { name: 'Deck enabled' })).toBeDisabled();

  // Ada shows it again.
  await reports.getByRole('button', { name: 'Show it again' }).click();
  await expect(reports.getByText(deck.name)).toBeHidden();
  expect((await mia.goto(`/d/${deck.id}`))?.status()).toBe(200);

  await visitor.close();
  await samContext.close();
});

test('quotas refuse a deck over the limit and show in the account', async ({
  page,
  fresh,
  ada,
}) => {
  const samCookies = await makeAccount(ada, fresh, SAM);
  await ada.updateSettings({ quotas: { storageMb: 50, decks: 1, photos: null, videos: null } });

  await page.context().clearCookies();
  await page.context().addCookies(samCookies);
  await page.goto('/app/account');
  const storage = page.getByRole('region', { name: 'Your storage' });
  await expect(storage.getByText('0 of 1')).toBeVisible();
  await expect(storage.getByText(/of 50 MB used/)).toBeVisible();
  await expect(storage.getByText(/their room comes back in about a week/)).toBeVisible();

  const sam = new Api(page.request, fresh.url);
  await sam.createDeck({ name: 'Dinner at eight' });
  const refused = await page.request.post('/api/decks', {
    headers: { origin: fresh.url },
    data: { name: 'One too many' },
  });
  expect(refused.status()).toBe(403);
  expect(await refused.json()).toMatchObject({ code: 'quota' });
});

test('the unlock gives more decks, and People counts against each person’s own limit', async ({
  page,
  fresh,
  ada,
}) => {
  await makeAccount(ada, fresh, SAM);
  await ada.updateSettings({ quotas: { storageMb: 30, decks: 20, photos: null, videos: null } });

  await page.goto('/app/settings/limits');
  const unlock = page.getByRole('region', { name: 'The unlock' });
  await expect(unlock.getByLabel('Decks with the unlock')).toHaveValue('100');
  await unlock.getByLabel('Sell the unlock').check();
  await unlock.getByLabel('Decks with the unlock').fill('50');
  await unlock.getByRole('button', { name: 'Save' }).click();
  await expect(unlock.getByRole('button', { name: 'Save' })).toBeDisabled();
  await page.reload();
  await expect(unlock.getByLabel('Decks with the unlock')).toHaveValue('50');

  await page.goto('/app/settings/people');
  const row = page.getByRole('row', { name: new RegExp(SAM.name) });
  await expect(row).toContainText('0 of 20');
  await row.getByRole('button', { name: /^Actions for/ }).click();
  await page.getByRole('button', { name: 'Give the unlock' }).click();
  await expect(row).toContainText('0 of 50');
  await expect(row).toContainText('of 1 GB');
});

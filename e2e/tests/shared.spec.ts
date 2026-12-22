// Shared decks (M23): adding a member, a stale save, leaving, and joining by a one-time link.
// Each test starts a server of its own: they sign several people in, and sign-in is rate limited.
import { test as base, expect, request, type Browser, type Cookie } from '@playwright/test';

import { Api } from '../support/api';
import { OWNER, startDaymark, type Daymark } from '../support/server';

const test = base.extend<{ fresh: Daymark; ada: Api }>({
  fresh: async ({}, use) => {
    const daymark = await startDaymark();
    await use(daymark);
    await daymark.stop();
  },
  baseURL: async ({ fresh }, use) => use(fresh.url),
  /** The seeded owner, signed in through `page`. */
  ada: async ({ page, fresh }, use) => {
    const api = new Api(page.request, fresh.url);
    await api.signIn();
    await use(api);
  },
});

const MIA = { name: 'Mia Holm', email: 'mia@example.test', password: 'a fictional passphrase' };

/** Makes an account through an admin's invitation, which needs no mail (M35). */
async function makeAccount(ada: Api, fresh: Daymark, person: typeof MIA) {
  const { link } = await ada.invite(person.email);
  const token = new URL(link).pathname.split('/').pop() ?? '';
  // A context of its own: accepting signs the new person in.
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

async function pageWith(browser: Browser, fresh: Daymark, cookies: Cookie[]) {
  const context = await browser.newContext({ baseURL: fresh.url });
  await context.addCookies(cookies);
  return context.newPage();
}

test('an owner adds an editor, who meets a stale save and then leaves', async ({
  page,
  browser,
  fresh,
  ada,
}) => {
  const mia = await makeAccount(ada, fresh, MIA);
  const deck = await ada.createDeck({
    name: 'Ida’s 30th',
    moments: [{ headline: 'The party', localDateTime: '2031-06-12T19:30' }],
  });

  // Ada invites Mia by email in the members dialog. This server has no mail, so Ada gets the
  // link to send; nothing says whether Mia has an account until she accepts.
  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Members' }).click();
  const dialog = page.getByRole('dialog', { name: 'Members' });
  await dialog.getByLabel('Their email').fill(MIA.email);
  await dialog.getByRole('button', { name: 'Invite' }).click();
  const link = await dialog.getByLabel('Invitation link').inputValue();
  expect(link).toContain('/app/invite/');
  await expect(dialog.getByText(`Invited ${MIA.email}`)).toBeVisible();

  // Mia opens it signed in, joins, and sees the deck on her dashboard, shared by Ada.
  const miaPage = await pageWith(browser, fresh, mia);
  await miaPage.goto(link);
  await miaPage.getByRole('button', { name: 'Join the deck' }).click();
  await miaPage.goto('/app');
  await expect(miaPage.getByText(`Shared by ${OWNER.name} · you edit`)).toBeVisible();

  // While Mia's editor is open, Ada saves the moment first; Mia's change is refused.
  await miaPage.goto(`/app/decks/${deck.id}`);
  await expect(miaPage.getByLabel('Headline')).toHaveValue('The party');
  const [event] = deck.events;
  if (!event) throw new Error('The deck has no moment');
  await ada.updateEvent(deck.id, event.id, { headline: 'The party at the boathouse' });
  await miaPage.getByLabel('Headline').fill('The party!');
  const notice = miaPage.getByRole('alert').filter({ hasText: 'Someone else changed this moment' });
  await expect(notice).toBeVisible();
  await expect(notice.getByText('The party at the boathouse')).toBeVisible();
  await notice.getByRole('button', { name: 'Use their version' }).click();
  await expect(miaPage.getByLabel('Headline')).toHaveValue('The party at the boathouse');
  await expect(notice).toBeHidden();

  // Leaving is one click; the deck is gone from Mia's dashboard and stays with Ada.
  await miaPage.goto('/app');
  await miaPage.getByRole('button', { name: 'Leave Ida’s 30th' }).click();
  await expect(miaPage.getByRole('heading', { name: 'Ida’s 30th' })).toBeHidden();
  expect((await ada.decks()).map((d) => d.id)).toContain(deck.id);
  const gone = await miaPage.request.get(`/api/decks/${deck.id}`);
  expect(gone.status()).toBe(404);
});

test('a one-time link lets someone make an account for the deck while sign-up is closed', async ({
  page,
  browser,
  ada,
}) => {
  const deck = await ada.createDeck({
    name: 'Holm family reunion',
    moments: [{ headline: 'Arrival', localDateTime: '2031-08-01T15:00' }],
  });

  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Members' }).click();
  const dialog = page.getByRole('dialog', { name: 'Members' });
  await dialog.getByRole('button', { name: 'Anyone, by link' }).click();
  await dialog.getByLabel('As').selectOption('viewer');
  await dialog.getByRole('button', { name: 'Make a link' }).click();
  const link = await dialog.getByLabel('Invitation link').inputValue();
  expect(link).toContain('/app/invite/');

  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(link);
  await expect(stranger.getByRole('heading', { name: 'Join Holm family reunion' })).toBeVisible();
  await stranger.getByLabel('Your name').fill('Sam Dahl');
  await stranger.getByLabel('Email').fill('sam@example.test');
  await stranger.getByLabel('Password').fill('another fictional passphrase');
  await stranger.getByRole('button', { name: 'Make my account and join' }).click();
  await expect(stranger.getByText(`Shared by ${OWNER.name} · you view`)).toBeVisible();

  // A viewer sees the deck, not the editor.
  await stranger.goto(`/app/decks/${deck.id}`);
  await expect(stranger.getByText('shared this deck with you to see')).toBeVisible();
  await expect(stranger.getByLabel('Headline')).toHaveCount(0);

  // The link worked once.
  const again = await (await browser.newContext()).newPage();
  await again.goto(link);
  await expect(again.getByRole('heading', { name: 'Join Holm family reunion' })).toBeHidden();
});

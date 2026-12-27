// M32 Guest book and reactions: an admin allows guest books, the owner opens one on a deck, a
// visitor signs in from the deck to react and leave a greeting, the owner approves it in the
// editor, and then everyone sees it. A server of its own: it changes instance settings and
// several people sign in.
import { test as base, expect, request } from '@playwright/test';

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

test('a visitor greets a moment and the owner approves it', async ({
  page,
  browser,
  fresh,
  ada,
}) => {
  await makeAccount(ada, fresh, MIA);
  const deck = await ada.createDeck({
    name: 'Mira turns 7',
    access: 'link',
    moments: [{ headline: 'Garden party', localDateTime: '2031-06-12T15:00' }],
  });

  // Ada, an admin, allows guest books, then opens one on her deck.
  await page.goto('/app/settings/guests');
  const guests = page.getByRole('region', { name: 'Guests' });
  const allow = guests.getByRole('button', { name: 'Allow guest books' });
  await expect(allow).toHaveAttribute('aria-pressed', 'false');
  await allow.click();
  await expect(allow).toHaveAttribute('aria-pressed', 'true');
  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Deck settings' }).first().click();
  const settings = page.getByRole('dialog', { name: 'Deck settings' });
  await settings.getByRole('button', { name: 'Guest book', exact: true }).click();
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings).toBeHidden();

  // Mia, not signed in, opens the deck's guest book and is asked to sign in.
  const visitor = await browser.newContext({ baseURL: fresh.url });
  const mia = await visitor.newPage();
  await mia.goto(`/d/${deck.id}`);
  await mia.getByRole('button', { name: 'Guest book' }).click();
  const sheet = mia.getByRole('dialog', { name: 'Guest book' });
  await expect(sheet.getByText('Sign in to react or leave a greeting.')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Love, 0' })).toBeDisabled();
  await sheet.getByRole('link', { name: 'Sign in' }).click();
  await expect(mia.getByRole('heading', { name: 'Sign in to leave a greeting' })).toBeVisible();
  await mia.getByLabel('Email').fill(MIA.email);
  await mia.getByLabel('Password').fill(MIA.password);
  await mia.getByRole('button', { name: 'Sign in', exact: true }).click();

  // Back on the deck, she reacts and leaves a greeting, which waits for the owner.
  // On the moment she signed in from.
  await mia.waitForURL(`**/d/${deck.id}/${deck.events[0]?.id ?? ''}`);
  await mia.getByRole('button', { name: 'Guest book' }).click();
  const love = sheet.getByRole('button', { name: /^Love, / });
  await expect(love).toHaveAttribute('aria-pressed', 'false');
  await love.click();
  await expect(sheet.getByRole('button', { name: 'Love, 1' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await sheet.getByLabel('Leave a greeting').fill('Seven already! We’ll bring the kite.');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.getByRole('status')).toHaveText('Thank you. The owner sees it first.');
  await expect(sheet.getByText('Waiting for the owner')).toBeVisible();
  // “Delete” is a short word: its target still has to be 44 px each way.
  const remove = await sheet.getByRole('button', { name: 'Delete your greeting' }).boundingBox();
  expect(remove?.width).toBeGreaterThanOrEqual(44);
  expect(remove?.height).toBeGreaterThanOrEqual(44);
  await expectNoSeriousA11yIssues(mia);

  // Someone who isn't signed in sees the reaction, and no greeting yet.
  const stranger = await browser.newContext({ baseURL: fresh.url });
  const anyone = await stranger.newPage();
  await anyone.goto(`/d/${deck.id}`);
  await anyone.getByRole('button', { name: 'Guest book' }).click();
  const theirs = anyone.getByRole('dialog', { name: 'Guest book' });
  await expect(theirs.getByRole('button', { name: 'Love, 1' })).toBeVisible();
  await expect(theirs.getByText('No greetings yet.')).toBeVisible();

  // Ada approves it in the editor.
  await page.reload();
  await expect(page.getByText('1 waiting').first()).toBeVisible();
  const panel = page.getByRole('region', { name: 'Guest book' });
  await expect(panel.getByText('Seven already! We’ll bring the kite.')).toBeVisible();
  await panel.getByRole('button', { name: 'Approve the greeting from Mia Holm' }).click();
  await expect(panel.getByText(/^Shown · /)).toBeVisible();

  // Now everyone sees it, with its writer's name.
  await anyone.reload();
  await anyone.getByRole('button', { name: 'Guest book' }).click();
  await expect(theirs.getByText('Seven already! We’ll bring the kite.')).toBeVisible();
  await expect(theirs.getByText('Mia Holm')).toBeVisible();

  await visitor.close();
  await stranger.close();
});

test('a copy of a deck starts with its guest book and guests’ photos off', async ({
  page,
  ada,
}) => {
  const deck = await ada.createDeck({
    name: 'Mira turns 7',
    access: 'link',
    moments: [{ headline: 'Garden party', localDateTime: '2031-06-12T15:00' }],
  });
  await page.goto('/app/settings/guests');
  const guests = page.getByRole('region', { name: 'Guests' });
  for (const name of ['Allow guest books', 'Allow photos from guests']) {
    await guests.getByRole('button', { name }).click();
    await expect(guests.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
  }

  const settings = page.getByRole('dialog', { name: 'Deck settings' });
  const book = settings.getByRole('button', { name: 'Guest book', exact: true });
  const photos = settings.getByRole('button', { name: 'Guests may add photos' });
  const open = async (name: string) => {
    await page.getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
    await page.getByRole('button', { name: 'Deck settings', exact: true }).click();
  };
  const saveBothOn = async () => {
    await book.click();
    await photos.click();
    await settings.getByRole('button', { name: 'Save' }).click();
    await expect(settings).toBeHidden();
  };
  await page.goto('/app');
  await open(deck.name);
  await saveBothOn();

  await page.getByRole('button', { name: `More actions for ${deck.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
  const copy = `${deck.name} (copy)`;
  await open(copy);
  await expect(book).toHaveAttribute('aria-pressed', 'false');
  await expect(photos).toHaveAttribute('aria-pressed', 'false');

  // Its owner may switch both on again; the original kept them on all along.
  await saveBothOn();
  await page.reload();
  for (const name of [copy, deck.name]) {
    await open(name);
    await expect(book).toHaveAttribute('aria-pressed', 'true');
    await expect(photos).toHaveAttribute('aria-pressed', 'true');
    await settings.getByRole('button', { name: 'Cancel' }).click();
    await expect(settings).toBeHidden();
  }
});

test('signing in by a provider from the guest book comes back to the moment', async ({
  browser,
  fresh,
  ada,
}) => {
  await makeAccount(ada, fresh, MIA);
  const deck = await ada.createDeck({
    name: 'Mira turns 7',
    access: 'link',
    moments: [
      { headline: 'Garden party', localDateTime: '2031-06-12T15:00' },
      { headline: 'Treasure hunt', localDateTime: '2031-06-13T10:00' },
    ],
  });
  const hunt = deck.events[1]?.id ?? '';
  const visitor = await browser.newContext({ baseURL: fresh.url });
  const mia = await visitor.newPage();
  // GitHub stands in: the server has no keys here, so its button is added, and pressing it signs
  // Mia in and lands where the server sends everyone who comes back from a provider.
  await mia.route('**/api/instance', async (route) => {
    const res = await route.fetch();
    await route.fulfill({
      response: res,
      json: { ...((await res.json()) as object), providers: ['github'] },
    });
  });
  await mia.route('**/api/auth/sign-in/social', async (route) => {
    const res = await visitor.request.post('/api/auth/sign-in/email', {
      headers: { origin: fresh.url },
      data: { email: MIA.email, password: MIA.password },
    });
    expect(res.ok(), await res.text()).toBe(true);
    await route.fulfill({ json: { url: `${fresh.url}/app` } });
  });
  await mia.goto(`/app/guestbook/${deck.id}/${hunt}`);
  await mia.getByRole('button', { name: 'Continue with GitHub' }).click();
  await mia.waitForURL(`**/d/${deck.id}/${hunt}`);
  // Only that once: the app opens as usual afterwards.
  await mia.goto('/app');
  await expect(mia).toHaveURL(`${fresh.url}/app`);
  await expect(mia.getByRole('heading', { level: 1 })).toBeVisible();
  await visitor.close();
});

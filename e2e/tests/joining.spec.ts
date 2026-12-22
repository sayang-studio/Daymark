// Joining by oneself (M35): confirming the address by mail, an admin's approval, and signing in
// with a link by mail. A server of its own with mail into a local sink.
import { test as base, expect } from '@playwright/test';

import { Api } from '../support/api';
import { expectNoSeriousA11yIssues } from '../support/axe';
import { OWNER, startDaymark, type Daymark } from '../support/server';
import { startMailSink, type MailSink } from '../support/smtp';

const test = base.extend<{ mail: MailSink; fresh: Daymark }>({
  mail: async ({}, use) => {
    const sink = await startMailSink();
    await use(sink);
    await sink.stop();
  },
  fresh: async ({ mail }, use) => {
    const daymark = await startDaymark({ smtpPort: mail.port });
    await use(daymark);
    await daymark.stop();
  },
  baseURL: async ({ fresh }, use) => use(fresh.url),
});

const RUNA = { name: 'Runa Field', email: 'runa@example.test', password: 'a fictional passphrase' };

test('someone joins, confirms their address, waits for approval and signs in by a link', async ({
  page,
  browser,
  fresh,
  mail,
}) => {
  // Ada, the owner, opens joining with approval.
  const ada = await browser.newContext({ baseURL: fresh.url });
  const adaApi = new Api(ada.request, fresh.url);
  await adaApi.signIn();
  await adaApi.updateSettings({ registration: 'approval' });

  await page.goto('/app');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await expect(page.getByText('An admin of this Daymark lets new people in.')).toBeVisible();
  await page.getByLabel('Your name').fill(RUNA.name);
  await page.getByLabel('Email').fill(RUNA.email);
  await page.getByLabel('Password').fill(RUNA.password);
  // The bot guard turns away a form sent within two seconds of opening; a person takes longer.
  await page.waitForTimeout(2_100);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your mail' })).toBeVisible();
  await expectNoSeriousA11yIssues(page);

  // (Signing in before confirming is refused; the server's tests cover that, as sign-in here
  // is rate limited to three tries in ten seconds.)
  // The link confirms the address and comes back to sign in, signing nobody in by itself.
  await page.goto(await mail.linkTo(RUNA.email, /confirm/));
  await expect(page.getByText('Your address is confirmed. Sign in to continue.')).toBeVisible();
  await page.getByLabel('Email').fill(RUNA.email);
  await page.getByLabel('Password').fill(RUNA.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('An admin of this Daymark lets you in');

  // Ada approves Runa in People.
  const adaPage = await ada.newPage();
  await adaPage.goto('/app/settings/people');
  const row = adaPage.getByRole('row', { name: new RegExp(RUNA.name) });
  await expect(row.getByText('Waiting for approval').filter({ visible: true })).toBeVisible();
  await row.getByRole('button', { name: `Actions for ${RUNA.name}` }).click();
  await adaPage.getByRole('button', { name: 'Approve' }).click();
  await expect(row.getByText('Waiting for approval').filter({ visible: true })).toBeHidden();

  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();

  // Signed out, a link by mail signs Runa in again.
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByLabel('Email').fill(RUNA.email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your mail' })).toBeVisible();
  await page.goto(await mail.linkTo(RUNA.email, /sign in/));
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();

  // Nobody else got mail meant for an address that isn't here.
  expect(mail.mails.filter((m) => m.to.includes(OWNER.email))).toEqual([]);
  await adaApi.updateSettings({ registration: 'closed' });
  await ada.close();
});

test('an account made from a deck’s link waits for its address', async ({
  page,
  browser,
  fresh,
  mail,
}) => {
  const ada = await browser.newContext({ baseURL: fresh.url });
  const adaApi = new Api(ada.request, fresh.url);
  await adaApi.signIn();
  const deck = await adaApi.createDeck({ name: 'Midsummer at Lund' });
  const made = await ada.request.post(`/api/decks/${deck.id}/invites`, {
    data: { role: 'viewer' },
    headers: { origin: fresh.url },
  });
  const { link } = (await made.json()) as { link: string };
  await ada.close();

  const tove = { name: 'Tove Lund', email: 'tove@example.test', password: 'one more made-up one' };
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Join Midsummer at Lund' })).toBeVisible();
  await page.getByLabel('Your name').fill(tove.name);
  await page.getByLabel('Email').fill(tove.email);
  await page.getByLabel('Password').fill(tove.password);
  await page.getByRole('button', { name: 'Make my account and join' }).click();
  await expect(page.getByRole('heading', { name: 'Check your mail' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Midsummer at Lund');
  await expectNoSeriousA11yIssues(page);

  await page.goto(await mail.linkTo(tove.email, /confirm/));
  await expect(page.getByText('Your address is confirmed. Sign in to continue.')).toBeVisible();
  await page.getByLabel('Email').fill(tove.email);
  await page.getByLabel('Password').fill(tove.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(`Shared by ${OWNER.name} · you view`)).toBeVisible();
});

test('someone invited by mail hears that an admin lets them in', async ({
  page,
  browser,
  fresh,
  mail,
}) => {
  const origin = { origin: fresh.url };
  const ada = await browser.newContext({ baseURL: fresh.url });
  const adaApi = new Api(ada.request, fresh.url);
  await adaApi.signIn();
  // Noor is no admin, so her invitations wait for one.
  const { link } = (await (
    await ada.request.post('/api/admin/invites', { data: { role: 'user' }, headers: origin })
  ).json()) as { link: string };
  await adaApi.updateSettings({ registration: 'approval' });
  await ada.close();
  const noor = await browser.newContext({ baseURL: fresh.url });
  await noor.request.post(`/api/invites/${link.split('/').at(-1) ?? ''}`, {
    data: { name: 'Noor Vik', email: 'noor@example.test', password: 'a long fictional one' },
    headers: origin,
  });
  const deck = await new Api(noor.request, fresh.url).createDeck({ name: 'Harbour days' });
  await noor.request.post(`/api/decks/${deck.id}/members`, {
    data: { email: 'tove@example.test', role: 'viewer' },
    headers: origin,
  });
  await noor.close();

  await page.goto(await mail.linkTo('tove@example.test', /invited you/));
  await expect(page.getByRole('heading', { name: 'Join Harbour days' })).toBeVisible();
  await page.getByLabel('Your name').fill('Tove Lund');
  await page.getByLabel('Password').fill('one more made-up one');
  await page.getByRole('button', { name: 'Make my account and join' }).click();
  await expect(page.getByRole('heading', { name: 'Your account is made' })).toBeVisible();
  await expect(page.getByText('An admin of this Daymark lets you in.')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Harbour days');
  await expectNoSeriousA11yIssues(page);
});

test('someone who mailed a day’s invitations hears why no more go out', async ({
  browser,
  fresh,
}) => {
  const origin = { origin: fresh.url };
  const ada = await browser.newContext({ baseURL: fresh.url });
  await new Api(ada.request, fresh.url).signIn();
  const { link } = (await (
    await ada.request.post('/api/admin/invites', { data: { role: 'user' }, headers: origin })
  ).json()) as { link: string };
  const noor = await browser.newContext({ baseURL: fresh.url });
  await noor.request.post(`/api/invites/${link.split('/').at(-1) ?? ''}`, {
    data: { name: 'Noor Vik', email: 'noor@example.test', password: 'a long fictional one' },
    headers: origin,
  });
  const api = new Api(noor.request, fresh.url);
  const first = await api.createDeck({ name: 'Harbour days' });
  const second = await api.createDeck({ name: 'Harvest supper' });
  for (let i = 0; i < 30; i++) {
    const res = await noor.request.post(`/api/decks/${first.id}/members`, {
      data: { email: `guest${String(i)}@example.test`, role: 'viewer' },
      headers: origin,
    });
    expect(res.status()).toBe(201);
  }

  // Another deck of Noor's is held back too, and the dialog says what to do instead.
  const page = await noor.newPage();
  await page.goto(`/app/decks/${second.id}`);
  await page.getByRole('button', { name: 'Members' }).click();
  const dialog = page.getByRole('dialog', { name: 'Members' });
  await dialog.getByLabel('Their email').fill('tove@example.test');
  await dialog.getByLabel('As').selectOption('viewer');
  await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    'You’ve sent 30 invitations by email today',
  );
  await expect(dialog.getByRole('alert')).toContainText('Try again tomorrow, or make a link');
  await expectNoSeriousA11yIssues(page);

  // Noor's own address was never confirmed, as the invitation named none: People says so.
  const people = await ada.newPage();
  await people.goto('/app/settings/people');
  const panel = people.getByRole('region', { name: 'People' });
  await expect(panel.getByText(/^1 account uses an address nobody has confirmed/)).toBeVisible();
  const chip = (name: string) =>
    panel
      .getByRole('row', { name: new RegExp(name) })
      .getByText('Address never confirmed')
      .filter({ visible: true });
  await expect(chip('Noor Vik')).toBeVisible();
  await expect(chip(OWNER.name)).toHaveCount(0);
  await expectNoSeriousA11yIssues(people);
  await noor.close();
  await ada.close();
});

test('a new email takes effect once the link sent to it is opened', async ({
  browser,
  fresh,
  mail,
}) => {
  const ada = await browser.newContext({ baseURL: fresh.url });
  await new Api(ada.request, fresh.url).signIn();
  const page = await ada.newPage();
  await page.goto('/app/account');
  const profile = page.getByRole('region', { name: 'Name and email' });
  await profile.getByRole('button', { name: 'Edit name and email' }).click();
  const dialog = page.getByRole('dialog', { name: 'Name and email' });
  await dialog.getByLabel('Email', { exact: true }).fill('ada.new@example.test');
  await dialog.getByLabel('Your password, to change the email').fill(OWNER.password);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(profile.getByText('Open the link we sent to ada.new@example.test')).toBeVisible();
  await expect(profile.getByText(OWNER.email, { exact: true })).toBeVisible();

  await page.goto(await mail.linkTo('ada.new@example.test', /from now on/));
  await expect(page).toHaveURL(/\/app\/account$/);
  await expect(profile.getByText('ada.new@example.test', { exact: true })).toBeVisible();
  await ada.close();
});

test('someone deletes their own account, and the only admin can’t', async ({ browser, fresh }) => {
  const ada = await browser.newContext({ baseURL: fresh.url });
  const api = new Api(ada.request, fresh.url);
  await api.signIn();
  const { link } = (await (
    await ada.request.post('/api/admin/invites', {
      data: { role: 'user' },
      headers: { origin: fresh.url },
    })
  ).json()) as { link: string };
  const noor = { name: 'Noor Vik', email: 'noor@example.test', password: 'a long fictional one' };
  const theirs = await browser.newContext({ baseURL: fresh.url });
  const page = await theirs.newPage();
  await theirs.request.post(`/api/invites/${link.split('/').at(-1) ?? ''}`, {
    data: noor,
    headers: { origin: fresh.url },
  });
  const deck = await new Api(theirs.request, fresh.url).createDeck({ name: 'Noor’s summer' });

  await page.goto('/app/account');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete your account' });
  await expect(dialog).toContainText('1 deck');
  await expectNoSeriousA11yIssues(page);
  await dialog.getByLabel('Your password').fill('not the right one');
  await dialog.getByRole('button', { name: 'Delete my account' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Check your password');
  await dialog.getByLabel('Your password').fill(noor.password);
  await dialog.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect((await ada.request.get(`/d/${deck.id}`)).status()).toBe(404);

  // The link the Android app and the privacy page use opens the dialog at once.
  const admin = await ada.newPage();
  await admin.goto('/app/account#delete');
  const refused = admin.getByRole('dialog', { name: 'Delete your account' });
  await expect(refused).toContainText('You are the only admin');
  await expect(refused.getByRole('button', { name: 'Delete my account' })).toHaveCount(0);
  await ada.close();
  await theirs.close();
});

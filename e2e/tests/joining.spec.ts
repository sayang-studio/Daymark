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
  await adaPage.goto('/app/settings');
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

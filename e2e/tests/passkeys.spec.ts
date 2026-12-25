// Passkeys and two-step sign-in (M31): each test starts its own server, since it changes how the
// owner signs in.
import { createHmac } from 'node:crypto';

import { test as base, expect, type Page } from '@playwright/test';

import { expectNoSeriousA11yIssues } from '../support/axe';
import { OWNER, startDaymark, type Daymark } from '../support/server';

// Firefox's page crashes inside axe on the account screen (M29's Later has the follow-up), and on
// these screens too; the other two browsers check them.
const axe = async (page: Page) => {
  if (test.info().project.name !== 'firefox') await expectNoSeriousA11yIssues(page);
};

const test = base.extend<{ fresh: Daymark }>({
  fresh: async ({}, use) => {
    // `localhost`, not an IP address: browsers only keep passkeys for a name.
    const daymark = await startDaymark({ hostname: 'localhost' });
    await use(daymark);
    await daymark.stop();
  },
});

/** The code an authenticator app shows for a typed key now (RFC 6238). */
function totp(key: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of key.replace(/\s|=/g, '')) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  }
  const secret = Buffer.from(bits.match(/.{8}/g)?.map((b) => parseInt(b, 2)) ?? []);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0xf;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function signIn(page: Page, url: string, email: string, password: string) {
  await page.goto(`${url}/app`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function signOut(page: Page) {
  await page.goto(page.url().replace(/\/app.*$/, '/app/account'));
  await page.getByRole('button', { name: 'Sign out' }).last().click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
}

/** Signs out with a passkey at hand that answers at once: the suggestion signs straight in again. */
async function signOutToDecks(page: Page) {
  await page.goto(page.url().replace(/\/app.*$/, '/app/account'));
  const signedIn = page.waitForResponse('**/passkey/verify-authentication');
  await page.getByRole('button', { name: 'Sign out' }).last().click();
  expect((await signedIn).ok()).toBe(true);
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();
}

/** Turns on the authenticator app from the screen that's open; gives its key and the codes. */
async function setUpApp(page: Page, password: string) {
  await page.getByLabel('Your password').fill(password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible();
  const key = (await page.locator('.totp-key').textContent()) ?? '';
  await page.getByLabel('Enter the code it shows').fill(totp(key));
  await page.getByRole('button', { name: 'Turn on' }).click();
  const list = page.getByRole('list', { name: 'Recovery codes' });
  await expect(list).toBeVisible();
  const codes = await list.getByRole('listitem').allTextContents();
  expect(codes).toHaveLength(10);
  await axe(page);
  // They show only once, so Escape doesn't take them away.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(list).toBeVisible();
  await expect(page.getByRole('button', { name: 'Done' })).toBeHidden();
  await page.getByRole('button', { name: 'I’ve saved them' }).click();
  return { key, codes };
}

test('a code from an authenticator app, and a recovery code when the phone is lost', async ({
  page,
  fresh,
}) => {
  await signIn(page, fresh.url, OWNER.email, OWNER.password);
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();
  await page.goto(`${fresh.url}/app/account`);
  const panel = page.getByRole('region', { name: 'Signing in' });
  await expect(panel.getByText('Off', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Set up the authenticator app' }).click();
  const { key } = await setUpApp(page, OWNER.password);
  await expect(panel.getByText('10 of 10 recovery codes left')).toBeVisible();

  // New codes replace the old ones, and stay up until they are saved too.
  await panel.getByRole('button', { name: 'Manage the authenticator app' }).click();
  await page.getByRole('button', { name: 'Make new recovery codes' }).click();
  await page.getByLabel('Your password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Make new codes' }).click();
  const fresher = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem');
  await expect(fresher).toHaveCount(10);
  await expect(page.getByRole('button', { name: 'Done' })).toBeHidden();
  const codes = await fresher.allTextContents();
  await page.getByRole('button', { name: 'I’ve saved them' }).click();

  // Next time, the password is not enough.
  await signOut(page);
  await signIn(page, fresh.url, OWNER.email, OWNER.password);
  await expect(page.getByRole('heading', { name: 'One more step' })).toBeVisible();
  await axe(page);
  await page.getByLabel('Code').fill('000000');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert')).toContainText('That code isn’t right');
  await page.getByLabel('Code').fill(totp(key));
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();

  // A recovery code works once, typed however.
  await signOut(page);
  await signIn(page, fresh.url, OWNER.email, OWNER.password);
  await page.getByRole('button', { name: 'Use a recovery code instead' }).click();
  await page.getByLabel('Recovery code').fill((codes[0] ?? '').toUpperCase());
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();
  await page.goto(`${fresh.url}/app/account`);
  await expect(page.getByText('9 of 10 recovery codes')).toBeVisible();
});

test('an admin requires a second step: asked at the next sign-in, and a link clears a lost one', async ({
  page,
  browser,
  fresh,
}) => {
  // Sign-in is rate limited (three tries in ten seconds), so this test signs in twice in all.
  await signIn(page, fresh.url, OWNER.email, OWNER.password);
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();
  await page.goto(`${fresh.url}/app/settings/second-step`);
  await page.getByRole('radio', { name: /^Everyone/ }).check();
  await expect(page.getByRole('radio', { name: /^Everyone/ })).toBeChecked();
  // The owner's own session goes on: nobody is stopped mid-session.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Second step', level: 1 })).toBeVisible();

  // A member joins by invitation, in a browser of their own, and is asked for a second step.
  const made = await page.request.post(`${fresh.url}/api/admin/invites`, {
    data: { role: 'user' },
    headers: { origin: fresh.url },
  });
  const { link } = (await made.json()) as { link: string };
  const member = {
    name: 'Rosa Tamm',
    email: 'rosa@example.test',
    password: 'a long fictional one',
  };
  const theirs = await browser.newContext();
  const rosa = await theirs.newPage();
  const accepted = await rosa.request.post(
    `${fresh.url}/api/invites/${link.split('/').at(-1) ?? ''}`,
    { data: member, headers: { origin: fresh.url } },
  );
  expect(accepted.ok()).toBe(true);
  await rosa.goto(`${fresh.url}/app`);
  await expect(rosa.getByRole('heading', { name: 'Add a second step' })).toBeVisible();
  await axe(rosa);
  // Nothing else opens meanwhile.
  expect((await rosa.request.get(`${fresh.url}/api/decks`)).status()).toBe(403);
  await rosa.getByRole('button', { name: 'Set up an app' }).click();
  await setUpApp(rosa, member.password);
  await expect(rosa.getByRole('heading', { name: 'Your decks' })).toBeVisible();
  await theirs.close();

  // The owner sees it, and a password link for Rosa says it turns the app off.
  await page.goto(`${fresh.url}/app/settings/people`);
  const row = page.getByRole('row', { name: /Rosa Tamm/ });
  await expect(row.getByText('App', { exact: true }).filter({ visible: true })).toBeVisible();
  await row.getByRole('button', { name: 'Actions for Rosa Tamm' }).click();
  await page.getByRole('button', { name: 'Copy a new password link' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('turns off their authenticator app');
  await axe(page);
  await dialog.getByRole('button', { name: 'Make the link' }).click();
  await expect(dialog.getByLabel('Password link')).toHaveValue(/\/app\/reset-password\?token=/);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(row.getByText('Password only').filter({ visible: true })).toBeVisible();
});

test('a passkey signs in without the password', async ({ page, fresh, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium offers a virtual authenticator.');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  await signIn(page, fresh.url, OWNER.email, OWNER.password);
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();
  await page.goto(`${fresh.url}/app/account`);
  const panel = page.getByRole('region', { name: 'Signing in' });
  await panel.getByRole('button', { name: 'Add a passkey' }).click();
  const dialog = page.getByRole('dialog', { name: 'Passkeys' });
  await dialog.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(dialog.getByRole('status')).toContainText('Added');
  const passkeys = dialog.getByRole('list', { name: 'Your passkeys' });
  await expect(passkeys.getByText('Chrome on', { exact: false })).toBeVisible();
  await axe(page);

  // Rename it, and the overview names it too.
  await passkeys.getByRole('button', { name: /^Edit/ }).click();
  await passkeys.getByLabel('Name').fill('Work laptop');
  await passkeys.getByRole('button', { name: 'Save' }).click();
  await expect(passkeys.getByText('Work laptop')).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByText('1: Work laptop')).toBeVisible();

  // Nobody touches the key yet: it would answer the email field's suggestions by itself.
  const touch = (enabled: boolean) =>
    cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled });
  await touch(false);
  await signOut(page);
  const suggested = page.waitForResponse('**/passkey/generate-authenticate-options');
  await page.reload();
  await suggested;
  await expect(page.getByLabel('Email')).toHaveAttribute('autocomplete', 'username webauthn');

  // The button takes over from the suggestions. The virtual key only answers what is asked after its
  // touch is on, so that happens while the button's challenge is held back.
  await page.route(
    '**/passkey/generate-authenticate-options',
    async (route) => {
      await touch(true);
      await route.continue();
    },
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();

  // Picked among the email field's suggestions, the passkey signs in without the button.
  await signOutToDecks(page);

  // Removing it leaves the password.
  await page.goto(`${fresh.url}/app/account`);
  await panel.getByRole('button', { name: 'Manage passkeys' }).click();
  await passkeys.getByRole('button', { name: 'Edit Work laptop' }).click();
  await passkeys.getByRole('button', { name: 'Remove' }).click();
  await expect(passkeys).toBeHidden();
});

test('a new password replaces the old one, from the account overview', async ({ page, fresh }) => {
  await signIn(page, fresh.url, OWNER.email, OWNER.password);
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();
  await page.goto(`${fresh.url}/app/account`);
  const panel = page.getByRole('region', { name: 'Signing in' });
  await panel.getByRole('button', { name: 'Change password' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change password' });
  await axe(page);
  await dialog.getByLabel('Current password').fill('not the right one');
  await dialog.getByLabel('New password').fill('another long fictional one');
  await dialog.getByRole('button', { name: 'Change password' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Check your current password');
  await dialog.getByLabel('Current password').fill(OWNER.password);
  await dialog.getByRole('button', { name: 'Change password' }).click();
  await expect(dialog).toBeHidden();
  await expect(panel.getByRole('status')).toContainText('Password changed');

  await signOut(page);
  await signIn(page, fresh.url, OWNER.email, 'another long fictional one');
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();
});

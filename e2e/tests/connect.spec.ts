// M35: connecting a Google, Facebook or GitHub account to one's own, and disconnecting it, on the
// account screen. The server's side is in `sign-up.test.ts`; here a stand-in keeps the connections.
import type { Page } from '@playwright/test';

import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test } from '../support/fixtures';

type Link = { id: string; providerId: string };

/** GitHub stands in: the server has no keys, so its button and its connections are added here. */
async function withGitHub(page: Page, origin: string, { password = true } = {}) {
  let links: Link[] = password ? [] : [{ id: 'link-1', providerId: 'github' }];
  await page.route('**/api/instance', async (route) => {
    const res = await route.fetch();
    const instance = (await res.json()) as object;
    await route.fulfill({ response: res, json: { ...instance, providers: ['github'] } });
  });
  await page.route('**/api/account/sign-in', async (route) => {
    const res = await route.fetch();
    const methods = (await res.json()) as object;
    await route.fulfill({ response: res, json: { ...methods, password, providers: links } });
  });
  await page.route('**/api/auth/link-social', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ provider: 'github' });
    links = [{ id: 'link-1', providerId: 'github' }];
    // Where the server sends everyone who comes back from a provider.
    await route.fulfill({ json: { url: `${origin}/app/account?linked=github` } });
  });
  await page.route('**/api/account/providers/*', async (route) => {
    expect(route.request().method()).toBe('DELETE');
    links = links.filter((l) => !route.request().url().endsWith(`/${l.id}`));
    await route.fulfill({ status: 200, json: null });
  });
}

test('connect GitHub on the account screen, then disconnect it', async ({
  page,
  owner,
  daymark,
}) => {
  void owner;
  await withGitHub(page, daymark.url);
  await page.goto('/app/account');
  const panel = page.getByRole('region', { name: 'Signing in' });
  const row = panel.getByRole('listitem').filter({ hasText: 'GitHub' });
  await expect(row.getByText('Not connected')).toBeVisible();

  await row.getByRole('button', { name: 'Connect GitHub' }).click();
  await expect(panel.getByText('GitHub is connected.')).toBeVisible();
  // Said once: a reload doesn't say it again.
  await expect(page).toHaveURL(`${daymark.url}/app/account`);
  await expect(row.getByText('Connected', { exact: true })).toBeVisible();

  await row.getByRole('button', { name: 'Disconnect GitHub' }).click();
  await expect(panel.getByText('GitHub is disconnected.')).toBeVisible();
  await expect(row.getByText('Not connected')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Connect GitHub' })).toBeEnabled();
});

test('the only way in can’t be disconnected, and a failed connection says so', async ({
  page,
  owner,
  daymark,
}) => {
  void owner;
  await withGitHub(page, daymark.url, { password: false });
  await page.goto('/app/account?error=email_doesn%27t_match');
  const panel = page.getByRole('region', { name: 'Signing in' });
  await expect(
    panel.getByText('That account uses another email address, or hasn’t confirmed it.'),
  ).toBeVisible();
  await expect(panel.getByText('Connected, your only way in')).toBeVisible();
  const disconnect = panel.getByRole('button', { name: 'Disconnect GitHub' });
  await expect(disconnect).toBeDisabled();
  await expect(disconnect).toHaveAccessibleDescription(/only way in/);
  await expectNoSeriousA11yIssues(page);
});

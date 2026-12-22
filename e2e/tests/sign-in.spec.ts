// Signing in, where the server says something the screen didn't know when it opened.
import { expect, test } from '../support/fixtures';

test('a password link that no longer works says so before a password is typed', async ({
  page,
}) => {
  await page.goto('/app/reset-password?token=used-already');
  await expect(page.getByRole('heading', { name: 'This link has run out' })).toBeVisible();
  await expect(page.locator('input[type=password]')).toHaveCount(0);

  // One that works still shows the form.
  await page.route('**/api/password-link', (route) => route.fulfill({ json: { works: true } }));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await expect(page.locator('input[type=password]')).toBeVisible();
});

test('one password for several accounts asks for the email too', async ({ page }) => {
  // Single-owner mode switched on after a second account was made.
  await page.route('**/api/instance', async (route) => {
    const res = await route.fetch();
    await route.fulfill({
      json: { ...((await res.json()) as object), mode: 'single-owner', signUp: 'closed' },
    });
  });
  await page.route('**/api/owner/sign-in', (route) =>
    route.fulfill({ status: 409, json: { error: 'Several', code: 'email-needed' } }),
  );
  await page.goto('/app/');
  await expect(page.getByLabel('Email')).toHaveCount(0);
  await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'This Daymark has more than one account. Enter your email too.',
  );
  await expect(page.getByLabel('Email')).toBeFocused();
});

// Accessibility checks with axe on the public pages and the management app.
import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';

// Axe on every page a visitor or owner meets first. Serious and critical findings fail.

test.use({ reducedMotion: 'reduce' });

const moments = [
  {
    headline: 'Lanterns on the harbour',
    eyebrow: 'Old town · Midsummer',
    localDateTime: '2031-06-21T22:00',
  },
  {
    headline: 'Breakfast on the pier',
    localDateTime: '2031-06-22T09:00',
    theme: { countdown: 'days' },
  },
  { headline: 'We met here', localDateTime: '2020-06-21T22:00', arrivalText: 'Here we are' },
];

test('the landing page', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('h1')).toBeVisible();
  await expectNoSeriousA11yIssues(page);
});

test('the privacy policy', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.locator('h1')).toContainText('Privacy policy');
  await expectNoSeriousA11yIssues(page);
});

test('a public deck, and its list of moments', async ({ page, owner, browser, daymark }) => {
  const deck = await owner.createDeck({ name: unique('Harbour days'), access: 'link', moments });
  const guest = await (
    await browser.newContext({ baseURL: daymark.url, reducedMotion: 'reduce' })
  ).newPage();
  await guest.goto(`/d/${deck.id}`);
  await expect(guest.getByRole('heading', { name: 'Lanterns on the harbour' })).toBeVisible();
  await expectNoSeriousA11yIssues(guest);
  await guest.getByRole('button', { name: 'All moments' }).click();
  await expect(guest.getByRole('dialog', { name: 'All moments' })).toBeVisible();
  await expectNoSeriousA11yIssues(guest);
  await guest.context().close();
  void page;
});

test('the password gate, with and without an error', async ({ owner, browser, daymark }) => {
  const deck = await owner.createDeck({
    name: unique('Secret supper'),
    access: 'password',
    password: 'elderflower',
    moments,
  });
  const guest = await (await browser.newContext({ baseURL: daymark.url })).newPage();
  await guest.goto(`/d/${deck.id}`);
  await expect(guest.getByRole('button', { name: 'Open deck' })).toBeVisible();
  await expectNoSeriousA11yIssues(guest);
  await guest.getByLabel('Password').fill('not it');
  await guest.getByRole('button', { name: 'Open deck' }).click();
  await expect(guest.getByRole('alert')).toBeVisible();
  await expectNoSeriousA11yIssues(guest);
  await guest.context().close();
});

test('the dashboard and its arrange mode', async ({ page, owner }) => {
  await owner.createDeck({ name: unique('Dashboard one'), moments });
  await owner.createDeck({ name: unique('Dashboard two'), moments: [] });
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'Your decks' })).toBeVisible();
  await expect(page.locator('article.card').first()).toBeVisible();
  await expectNoSeriousA11yIssues(page);
  await page.getByRole('button', { name: 'Arrange' }).click();
  await expectNoSeriousA11yIssues(page);
});

test('the editor, and its share dialog', async ({ page, owner }) => {
  const deck = await owner.createDeck({ name: unique('Editor check'), moments, order: 'manual' });
  await page.goto(`/app/decks/${deck.id}`);
  await expect(page.getByLabel('Headline')).toHaveValue('Lanterns on the harbour');
  await expectNoSeriousA11yIssues(page);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Share and access' })).toBeVisible();
  await expectNoSeriousA11yIssues(page);
});

test('a public deck works from the keyboard alone', async ({
  owner,
  browser,
  daymark,
  browserName,
}) => {
  const deck = await owner.createDeck({ name: unique('Keyboard deck'), access: 'link', moments });
  const guest = await (
    await browser.newContext({ baseURL: daymark.url, reducedMotion: 'reduce' })
  ).newPage();
  await guest.goto(`/d/${deck.id}#1`);
  await expect(guest.locator('#moment-1')).toHaveClass(/is-active/);

  // Tab reaches every control, and each has a name a screen reader can read.
  const names: string[] = [];
  // WebKit only tabs to buttons when its own setting says so; Option-Tab always does.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  for (let i = 0; i < 20; i++) {
    await guest.keyboard.press(tab);
    const focused = await guest.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      return el.getAttribute('aria-label') ?? el.textContent?.trim().replace(/\s+/g, ' ') ?? '';
    });
    // Past the last control, focus leaves the page.
    if (focused === null) break;
    names.push(focused);
  }
  for (const expected of ['All moments', 'Moments', 'Go to Breakfast on the pier', 'Next moment']) {
    expect(names, `Tab never reached “${expected}”`).toContain(expected);
  }
  expect(
    names.filter((n) => n === ''),
    'a focused control without a name',
  ).toEqual([]);

  // The arrow keys and End move through the moments; the list opens and closes with the keyboard.
  await guest.locator('body').click({ position: { x: 5, y: 300 } });
  await guest.keyboard.press('ArrowDown');
  await expect(guest.locator('#moment-2')).toHaveClass(/is-active/);
  await guest.keyboard.press('End');
  await expect(guest.locator('#moment-3')).toHaveClass(/is-active/);
  await guest.getByRole('button', { name: 'All moments' }).focus();
  await guest.keyboard.press('Enter');
  const sheet = guest.getByRole('dialog', { name: 'All moments' });
  await expect(sheet).toBeVisible();
  await guest.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await guest.context().close();
});

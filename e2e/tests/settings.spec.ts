// The admins' settings screen.
import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';

test('the settings screen keeps registration closed without mail, lists domains and switches image sources', async ({
  page,
  owner,
  api,
}) => {
  const deck = await owner.createDeck({
    name: unique('Settings check'),
    moments: [{ headline: 'A quiet evening', localDateTime: '2031-09-01T19:00' }],
  });
  const before = await owner.settings();
  try {
    await page.goto('/app/settings');
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    // The overview says how each part stands and opens its page; back returns to it.
    await expect(page.getByRole('link', { name: /^Photographs/ })).toContainText('Uploads');
    await expectNoSeriousA11yIssues(page);
    await page.getByRole('link', { name: /^Joining/ }).click();
    await expect(page).toHaveURL(/\/app\/settings\/joining$/);
    await expect(page.getByRole('heading', { name: 'Joining', level: 1 })).toBeVisible();

    // Without mail, people join by invitation only (M35): the other choices wait for it.
    await expect(page.getByText('Mail isn’t set up on this Daymark')).toBeVisible();
    await expect(page.getByRole('radio', { name: /Invitation only/ })).toBeChecked();
    await expect(page.getByRole('radio', { name: /^Open/ })).toBeDisabled();
    await expect(page.getByRole('radio', { name: /With approval/ })).toBeDisabled();
    const domains = page.getByLabel('Email domains that may join');
    await domains.fill('Example.test\n@example.org');
    await page.getByRole('button', { name: 'Save domains' }).click();
    await expect(page.getByRole('button', { name: 'Save domains' })).toBeDisabled();
    await page.reload();
    await expect(domains).toHaveValue('example.test\nexample.org');
    await page.getByRole('link', { name: '← Settings' }).click();
    await page.getByRole('link', { name: /^Photographs/ }).click();
    const uploads = page.getByRole('button', { name: 'Uploads', exact: true });
    await uploads.click();
    await expect(uploads).toHaveAttribute('aria-pressed', 'false');

    // Saved, not just shown: a reload keeps it.
    await page.reload();
    await expect(uploads).toHaveAttribute('aria-pressed', 'false');
    const instance = await page.request.get('/api/instance');
    expect(await instance.json()).toMatchObject({ signUp: 'closed', signUpDomains: true });

    // The editor follows: no upload button while uploads are off.
    await page.goto(`/app/decks/${deck.id}`);
    await expect(page.getByLabel('Headline')).toHaveValue('A quiet evening');
    await expect(page.getByRole('button', { name: 'Upload photographs' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Choose from the library' })).toBeVisible();
  } finally {
    await api.updateSettings({
      signUpDomains: before.signUpDomains,
      imageSources: before.imageSources,
    });
  }
});

test('an old mail’s link to the reports opens their page', async ({ page, owner }) => {
  await owner.settings();
  await page.goto('/app/settings#reports');
  await expect(page).toHaveURL(/\/app\/settings\/reports$/);
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
});

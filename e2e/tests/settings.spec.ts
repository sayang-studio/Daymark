import { expect, test, unique } from '../support/fixtures';

test('the settings screen switches registration and image sources', async ({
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

    const signUp = page.getByRole('button', { name: 'Anyone can sign up' });
    await expect(signUp).toHaveAttribute('aria-pressed', 'false');
    await signUp.click();
    await expect(signUp).toHaveAttribute('aria-pressed', 'true');
    const uploads = page.getByRole('button', { name: 'Uploads', exact: true });
    await uploads.click();
    await expect(uploads).toHaveAttribute('aria-pressed', 'false');

    // Saved, not just shown: a reload keeps both.
    await page.reload();
    await expect(signUp).toHaveAttribute('aria-pressed', 'true');
    await expect(uploads).toHaveAttribute('aria-pressed', 'false');
    const instance = await page.request.get('/api/instance');
    expect(((await instance.json()) as { signUp: string }).signUp).toBe('open');

    // The editor follows: no upload button while uploads are off.
    await page.goto(`/app/decks/${deck.id}`);
    await expect(page.getByLabel('Headline')).toHaveValue('A quiet evening');
    await expect(page.getByRole('button', { name: 'Upload photographs' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Choose from the library' })).toBeVisible();
  } finally {
    await api.updateSettings({
      registration: before.registration,
      imageSources: before.imageSources,
    });
  }
});

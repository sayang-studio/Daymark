// M46: the content pages each open with their demo deck, ask not to be indexed while indexing is
// off, and robots.txt and the sitemap follow the Search engines setting.
import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test } from '../support/fixtures';

const USE_CASES = ['birthday', 'wedding', 'trip', 'christmas', 'reunion'];

test('every content page opens, with its demo deck in the frame', async ({ page }) => {
  for (const useCase of USE_CASES) {
    await page.goto(`/countdown/${useCase}`);
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, nofollow',
    );
    const frame = page.frameLocator('iframe[title^="Demo deck"]');
    await expect(frame.locator('.dm-moment').first()).toBeVisible();
  }
  await page.goto('/self-hosting');
  await expect(page.locator('h1')).toBeVisible();
  await expectNoSeriousA11yIssues(page);
  await page.goto('/countdown/trip');
  await expectNoSeriousA11yIssues(page);
});

test('robots.txt and the sitemap follow the Search engines setting', async ({
  page,
  api,
  owner,
}) => {
  const before = await owner.settings();
  try {
    await api.updateSettings({ searchIndexing: false, discoverableDecks: false });
    expect(await (await page.request.get('/robots.txt')).text()).toContain('Disallow: /\n');
    expect((await page.request.get('/sitemap.xml')).status()).toBe(404);

    await page.goto('/app/settings/front-page');
    const index = page.getByRole('button', { name: 'Let search engines index the landing page' });
    await expect(index).toHaveAttribute('aria-pressed', 'false');
    await index.click();
    await expect(index).toHaveAttribute('aria-pressed', 'true');

    const robots = await (await page.request.get('/robots.txt')).text();
    expect(robots).toContain('Allow: /\n');
    expect(robots).toContain('Disallow: /app/');
    expect(robots).toMatch(/Sitemap: http.*\/sitemap\.xml/);
    const sitemap = await (await page.request.get('/sitemap.xml')).text();
    for (const path of ['/countdown/birthday', '/self-hosting', '/privacy']) {
      expect(sitemap).toContain(`${path}</loc>`);
    }
    await page.goto('/countdown/wedding');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /^index, follow/);
  } finally {
    await api.updateSettings({
      searchIndexing: before.searchIndexing,
      discoverableDecks: before.discoverableDecks,
    });
  }
});

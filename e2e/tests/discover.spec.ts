// M30: an admin lets owners open decks to search engines, an owner turns it on for a deck in Share
// and access, and the deck's page loses `noindex` and joins the sitemap, without its covered moment.
import { expect, test, unique } from '../support/fixtures';

test('let search engines find a deck', async ({ page, owner, api, browser, daymark }) => {
  const name = unique('Harbour Lights');
  const deck = await owner.createDeck({
    name,
    access: 'link',
    moments: [
      {
        headline: 'A covered surprise',
        localDateTime: '2031-03-01T18:00',
        reveal: { localDateTime: '2031-02-28T18:00', timeZone: 'UTC' },
      },
      { headline: 'Lanterns on the water', localDateTime: '2031-06-21T21:00' },
    ],
  });
  const path = `/d/${deck.id}`;
  const before = await owner.settings();
  const context = await browser.newContext({ baseURL: daymark.url });
  const guest = await context.newPage();
  const robots = () => guest.locator('meta[name="robots"]').getAttribute('content');
  try {
    // Off by default: the deck says noindex.
    await guest.goto(path);
    expect(await robots()).toBe('noindex, nofollow');

    await page.goto('/app/settings/front-page');
    const allow = page.getByRole('button', { name: 'Let owners open decks to search engines' });
    await expect(allow).toHaveAttribute('aria-pressed', 'false');
    await allow.click();
    await expect(allow).toHaveAttribute('aria-pressed', 'true');

    await page.goto(`/app/decks/${deck.id}`);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Share and access' });
    const findable = dialog.getByRole('button', { name: 'Let search engines find this deck' });
    await expect(findable).toHaveAttribute('aria-pressed', 'false');
    await findable.click();
    await expect(findable).toHaveAttribute('aria-pressed', 'true');
    await dialog.getByRole('button', { name: 'Done' }).click();

    await guest.goto(path);
    expect(await robots()).toContain('index, follow');
    const ld = await guest.locator('script[type="application/ld+json"]').textContent();
    expect(ld).toContain('Lanterns on the water');
    expect(ld).not.toContain('A covered surprise');

    const sitemap = await (await context.request.get('/sitemap.xml')).text();
    expect(sitemap).toContain(path);
  } finally {
    await api.updateDeck(deck.id, { discoverable: false });
    await api.updateSettings({ discoverableDecks: before.discoverableDecks });
    await context.close();
  }
});

test('a password deck can’t be found by search engines', async ({ page, owner, api }) => {
  const deck = await owner.createDeck({
    name: unique('Family only'),
    access: 'password',
    password: 'a secret one',
    moments: [{ headline: 'Sunday lunch', localDateTime: '2031-05-04T12:00' }],
  });
  const before = await owner.settings();
  try {
    await api.updateSettings({ discoverableDecks: true });
    await page.goto(`/app/decks/${deck.id}`);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Share and access' });
    await expect(
      dialog.getByRole('button', { name: 'Let search engines find this deck' }),
    ).toBeDisabled();
    await expect(dialog.getByText(/without a password, can be found/)).toBeVisible();
  } finally {
    await api.updateSettings({ discoverableDecks: before.discoverableDecks });
  }
});

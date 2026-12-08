// A deck on the Home Screen and offline, and the editor on a phone.
import { devices, type Page } from '@playwright/test';

import { expectNoSeriousA11yIssues } from '../support/axe';
import { landscapePng } from '../support/images';
import { expect, test, unique } from '../support/fixtures';

// M19: a deck on the Home Screen and offline, and the editor on a phone.

const moments = [
  { headline: 'Snow on the mountain', localDateTime: '2031-02-01T09:00' },
  { headline: 'First swim of the summer', localDateTime: '2031-06-21T12:00' },
];

/** Waits until the offline worker controls the page and has kept it. */
async function keptOffline(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration('/d/');
        if (!registration?.active || !navigator.serviceWorker.controller) return false;
        const url = new URL(location.href);
        url.hash = '';
        return !!(await caches.match(url.href));
      }),
    )
    .toBe(true);
}

test.describe('a deck on the Home Screen', () => {
  test('has its own manifest and an icon cut from its first photograph', async ({
    owner,
    page,
  }) => {
    const source = await owner.uploadImage('alps.png', 'image/png', await landscapePng());
    const deck = await owner.createDeck({
      name: unique('Winter in the mountains'),
      access: 'link',
      moments,
    });
    await owner.updateEvent(deck.id, deck.events[0]?.id ?? '', {
      images: [{ source, focus: { x: 0.25, y: 0.5 } }],
    });
    await page.goto(`/d/${deck.id}`);
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href).toBe(`/d/${deck.id}/manifest.webmanifest`);
    const manifest = (await (await page.request.get(href ?? '')).json()) as {
      name: string;
      start_url: string;
      display: string;
      icons: { src: string; sizes: string }[];
    };
    expect(manifest).toMatchObject({
      name: deck.name,
      start_url: `/d/${deck.id}`,
      display: 'fullscreen',
    });
    const icon = await page.request.get(manifest.icons[1]?.src ?? '');
    expect(icon.headers()['content-type']).toBe('image/png');
    const { default: sharp } = await import('sharp');
    const meta = await sharp(await icon.body()).metadata();
    expect([meta.width, meta.height]).toEqual([512, 512]);
  });

  test('shows iOS visitors how to add it, until they dismiss it', async ({
    browser,
    owner,
    daymark,
  }) => {
    const deck = await owner.createDeck({ name: unique('Summer'), access: 'link', moments });
    const iphone = devices['iPhone 13'];
    const context = await browser.newContext({
      baseURL: daymark.url,
      userAgent: iphone.userAgent,
      viewport: iphone.viewport,
      hasTouch: true,
    });
    const page = await context.newPage();
    await page.goto(`/d/${deck.id}`);
    const hint = page.getByRole('complementary', { name: 'Keep this deck on your Home Screen' });
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('Add to Home Screen');
    await expectNoSeriousA11yIssues(page);
    await hint.getByRole('button', { name: 'Dismiss' }).click();
    await expect(hint).toBeHidden();
    await page.reload();
    await expect(page.locator('.dm-moment').first()).toBeVisible();
    await expect(hint).toBeHidden();
    await context.close();
  });

  test('leaves the hint out on other phones and computers', async ({ owner, page }) => {
    const deck = await owner.createDeck({ name: unique('Summer'), access: 'link', moments });
    await page.goto(`/d/${deck.id}`);
    await expect(page.locator('.dm-moment').first()).toBeVisible();
    await expect(page.locator('[data-install-hint]')).toBeHidden();
  });
});

test.describe('a deck offline', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Playwright takes only Chromium offline with a service worker',
  );

  test('opens and keeps counting without a connection after one visit', async ({
    browser,
    owner,
    daymark,
  }) => {
    const deck = await owner.createDeck({ name: unique('Offline'), access: 'link', moments });
    // A visitor: no session.
    const context = await browser.newContext({ baseURL: daymark.url });
    const page = await context.newPage();
    await page.goto(`/d/${deck.id}`);
    await keptOffline(page);

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Snow on the mountain' })).toBeVisible();
    const seconds = page.locator('.dm-moment.is-active [data-cd="s"]').first();
    const before = await seconds.textContent();
    await expect(seconds).not.toHaveText(before ?? '', { timeout: 3000 });

    // Nothing of the management app or the API was kept.
    const kept = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
      }
      return urls;
    });
    expect(kept.some((u) => /\/api\/|\/app(\/|$)/.test(new URL(u).pathname))).toBe(false);
    await context.close();
  });

  for (const [change, patch] of [
    ['private', { access: 'private' }],
    ['password-protected', { access: 'password', password: 'fictional-pass' }],
    ['disabled', { enabled: false }],
  ] as const) {
    test(`never shows a kept copy of a deck made ${change} since`, async ({
      browser,
      owner,
      daymark,
    }) => {
      const deck = await owner.createDeck({ name: unique('Revoked'), access: 'link', moments });
      const context = await browser.newContext({ baseURL: daymark.url });
      const page = await context.newPage();
      await page.goto(`/d/${deck.id}`);
      await keptOffline(page);

      await owner.updateDeck(deck.id, patch);
      // Online, the server's answer wins and the kept copy goes.
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Snow on the mountain' })).toBeHidden();
      // Offline afterwards, there is nothing left to show.
      await context.setOffline(true);
      await page.reload().catch(() => undefined);
      await expect(page.getByRole('heading', { name: 'Snow on the mountain' })).toBeHidden();
      await context.close();
    });
  }
});

test.describe('the editor on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('keeps the moments in a sheet and the preview a tap away', async ({ owner, page }) => {
    const deck = await owner.createDeck({ name: unique('Phone deck'), moments });
    await page.goto(`/app/decks/${deck.id}`);
    // One column: no side panel or preview beside the form.
    await expect(page.getByRole('textbox', { name: 'Headline' })).toHaveValue(
      'Snow on the mountain',
    );
    await expect(page.getByRole('region', { name: 'Moments' })).toHaveCount(0);
    await expect(page.getByRole('complementary', { name: 'Live preview' })).toHaveCount(0);

    const dock = page.getByRole('navigation', { name: 'Editor' });
    await expect(dock.getByRole('status')).toHaveText('All changes saved');
    for (const button of await dock.getByRole('button').all()) {
      const box = await button.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    // Fields are tall, with text large enough that iOS doesn't zoom in.
    const date = page.getByLabel('Date');
    expect((await date.boundingBox())?.height).toBeGreaterThanOrEqual(48);
    expect(await date.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
    await expectNoSeriousA11yIssues(page);

    await dock.getByRole('button', { name: /Moments · 2/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Moments' });
    await expect(sheet).toBeVisible();
    await expectNoSeriousA11yIssues(page);
    await sheet.getByRole('button', { name: /First swim of the summer/ }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('textbox', { name: 'Headline' })).toHaveValue(
      'First swim of the summer',
    );

    await page.getByRole('textbox', { name: 'Headline' }).fill('First swim, at last');
    await expect(dock.getByRole('status')).toHaveText('All changes saved');
    await dock.getByRole('button', { name: 'Preview' }).click();
    const preview = page.getByRole('dialog', { name: 'Preview' });
    await expect(preview.locator('.dm-moment.is-active .dm-headline')).toHaveText(
      'First swim, at last',
    );
    await preview.getByRole('button', { name: 'Close preview' }).click();
    await expect(preview).toBeHidden();
  });

  test('moves moments with buttons in the sheet while the order is manual', async ({
    owner,
    page,
  }) => {
    const deck = await owner.createDeck({ name: unique('Manual'), moments, order: 'manual' });
    await page.goto(`/app/decks/${deck.id}`);
    await page.getByRole('button', { name: /Moments · 2/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Moments' });
    await sheet.getByRole('button', { name: 'Move First swim of the summer up' }).click();
    await expect(sheet.locator('.mrow').first()).toContainText('First swim of the summer');
    await expect
      .poll(async () => (await owner.deck(deck.id)).events.map((e) => e.headline))
      .toEqual(['First swim of the summer', 'Snow on the mountain']);
  });
});

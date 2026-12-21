// The management app and the front page on a phone: no screen is wider than the phone, the account menu opens on
// screen, and the account and settings panels are no taller than what they hold.
import type { Locator } from '@playwright/test';

import { expect, test } from '../support/fixtures';

const box = async (of: Locator) => {
  const at = await of.boundingBox();
  if (!at) throw new Error('Not on the page');
  return at;
};

for (const width of [360, 412]) {
  test.describe(`${String(width)} px wide`, () => {
    test.use({
      viewport: { width, height: 800 },
      hasTouch: true,
      // Firefox has no mobile emulation; the size and touch still apply.
      isMobile: async ({ browserName }, use) => use(browserName !== 'firefox'),
    });

    for (const path of [
      '/app/',
      '/app/library',
      '/app/account',
      '/app/settings',
      '/app/settings/people',
      '/app/settings/joining',
      '/app/settings/limits',
      '/app/settings/look',
    ]) {
      test(`${path} fits and its account menu opens on screen`, async ({ page, owner }) => {
        await owner.settings();
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await page.waitForLoadState('networkidle');
        // A page too wide makes the phone lay it out wider and zoom out.
        const wide = await page.evaluate((phone) => {
          const beyond = [...document.querySelectorAll('body *')]
            .filter((el) => el.getBoundingClientRect().right > phone + 1 && !el.closest('.sr-only'))
            .map((el) => `${el.tagName}.${el.className.toString()}`);
          return { scroll: document.documentElement.scrollWidth, beyond };
        }, width);
        expect(wide).toEqual({ scroll: width, beyond: [] });

        const avatar = page.getByRole('button', { name: 'Account menu' });
        const brand = await box(page.getByRole('banner').getByRole('link').first());
        const at = await box(avatar);
        // One row: the avatar beside the name, not under it.
        expect(at.y).toBeLessThan(brand.y + brand.height);
        await avatar.click();
        const menu = await box(page.locator('.menu-list'));
        expect(menu.x).toBeGreaterThanOrEqual(0);
        expect(menu.x + menu.width).toBeLessThanOrEqual(width);
      });
    }

    test('the front page keeps its name, way in and menu on one row', async ({ page, owner }) => {
      await owner.settings();
      await page.goto('/');
      const nav = page.getByRole('navigation', { name: 'Main' });
      const brand = await box(page.getByRole('banner').getByRole('link').first());
      const signIn = await box(nav.getByRole('link', { name: 'Sign in' }));
      expect(signIn.y).toBeLessThan(brand.y + brand.height);
      await expect(nav.getByRole('link', { name: 'Self-hosting' })).toBeHidden();
      await nav.getByRole('button', { name: 'Menu' }).click();
      const link = await box(nav.getByRole('link', { name: 'Self-hosting' }));
      expect(link.x).toBeGreaterThanOrEqual(0);
      expect(link.x + link.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });

    test('the limits end at their button, and an address in People stays in one piece', async ({
      page,
      owner,
    }) => {
      await owner.settings();
      await page.goto('/app/settings/limits');
      const quotas = page.getByRole('region', { name: 'Limits' });
      const panel = await box(quotas);
      const save = await box(quotas.getByRole('button', { name: 'Save limits' }));
      expect(panel.y + panel.height - (save.y + save.height)).toBeLessThan(40);

      await page.goto('/app/settings/people');
      const address = page.getByRole('region', { name: 'People' }).locator('.person-email').first();
      const lines = await address.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      });
      expect(lines).toBe(1);
    });
  });
}

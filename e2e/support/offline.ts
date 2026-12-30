// Waiting for a deck to be kept offline (M19).
import { expect, type Page } from '@playwright/test';

/** Waits until the offline worker controls the page and has kept it. */
export async function keptOffline(page: Page) {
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

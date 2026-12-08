// A deck on a phone: every moment fits, and swiping moves between them.
import type { Page } from '@playwright/test';

import { FROZEN_NOW, LAYOUT_MOMENTS, openMoment } from '../support/deck';
import { expect, test } from '../support/fixtures';

// The public deck on phones: every control on screen, big enough to hit, clear of the words, and
// (in Chromium, which can emulate them) clear of the notch and the home bar.

const PHONES = [
  // An iPhone with a notch: 47 px at the top, 34 px of home bar at the bottom.
  { name: 'iPhone', width: 390, height: 844, scale: 3, insets: { top: 47, bottom: 34 } },
  // An Android phone with a camera hole and gesture bar.
  { name: 'Android', width: 412, height: 915, scale: 2.625, insets: { top: 32, bottom: 24 } },
] as const;

type Box = { x: number; y: number; width: number; height: number; label: string; dot?: boolean };

/** The deck's visible controls and the active moment's words, as boxes on screen. */
function layout(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element, label: string) => {
      const r = el.getBoundingClientRect();
      const dot = el.classList.contains('dm-dotbtn');
      return { x: r.x, y: r.y, width: r.width, height: r.height, label, dot };
    };
    const shown = (el: Element) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return (
        r.width > 0 &&
        r.height > 0 &&
        style.visibility !== 'hidden' &&
        !el.closest('dialog:not([open])')
      );
    };
    const name = (el: Element) =>
      el.getAttribute('aria-label') ?? el.textContent?.trim().replace(/\s+/g, ' ') ?? el.tagName;
    const controls = [...document.querySelectorAll('.dm-deck button, .dm-deck a')]
      .filter(shown)
      .filter((el) => !el.closest('.dm-moment:not(.is-active)'))
      .map((el) => box(el, name(el)));
    const words = [
      ...document.querySelectorAll(
        '.dm-moment.is-active :is(.dm-eyebrow, .dm-headline, .dm-timer, .dm-when, .dm-arrived, .dm-since, .dm-route)',
      ),
      ...document.querySelectorAll('.dm-top .dm-title'),
    ]
      .filter(shown)
      .map((el) => box(el, el.className));
    return {
      controls,
      words,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
}

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

let ref = '';
test.beforeAll(async ({ browser, daymark }) => {
  const { Api } = await import('../support/api');
  const context = await browser.newContext({ baseURL: daymark.url });
  const api = new Api(context.request, daymark.url);
  await api.signIn();
  const deck = await api.createDeck({
    name: 'A year worth waiting for',
    access: 'link',
    order: 'manual',
    moments: LAYOUT_MOMENTS.map(({ name, ...moment }) => (void name, moment)),
  });
  ref = deck.id;
  await context.close();
});

test.use({ reducedMotion: 'reduce' });

for (const phone of PHONES) {
  test.describe(phone.name, () => {
    test.use({
      viewport: { width: phone.width, height: phone.height },
      deviceScaleFactor: phone.scale,
      hasTouch: true,
      // Firefox has no mobile emulation; the size and touch still apply.
      isMobile: async ({ browserName }, use) => use(browserName !== 'firefox'),
    });

    test('every moment fits, clear of the notch and the home bar', async ({
      page,
      browserName,
    }) => {
      const insets = browserName === 'chromium' ? phone.insets : { top: 0, bottom: 0 };
      if (browserName === 'chromium') {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send(
          'Emulation.setSafeAreaInsetsOverride' as never,
          {
            insets: { ...phone.insets, left: 0, right: 0 },
          } as never,
        );
      }
      await page.clock.setFixedTime(FROZEN_NOW);
      for (const [i, moment] of LAYOUT_MOMENTS.entries()) {
        await openMoment(page, ref, i + 1);
        const { controls, words, overflow } = await layout(page);
        const where = `${moment.name} on ${phone.name}`;
        expect(overflow, `${where}: sideways scroll`).toBeLessThanOrEqual(0);
        expect(controls.length, where).toBeGreaterThan(0);
        const safe = { top: insets.top, bottom: phone.height - insets.bottom };
        for (const c of [...controls, ...words]) {
          expect(c.x, `${where}: ${c.label} off the left edge`).toBeGreaterThanOrEqual(0);
          expect(c.x + c.width, `${where}: ${c.label} off the right edge`).toBeLessThanOrEqual(
            phone.width,
          );
          expect(c.y, `${where}: ${c.label} under the notch`).toBeGreaterThanOrEqual(safe.top);
          expect(c.y + c.height, `${where}: ${c.label} under the home bar`).toBeLessThanOrEqual(
            safe.bottom,
          );
        }
        for (const c of controls) {
          // The dots stack 44 × 28 (WCAG 2.2's minimum is 24); everything else gets 44 × 44.
          const least = c.dot ? 24 : 44;
          expect(
            Math.round(c.width),
            `${where}: ${c.label} is too narrow to tap`,
          ).toBeGreaterThanOrEqual(44);
          expect(
            Math.round(c.height),
            `${where}: ${c.label} is too short to tap`,
          ).toBeGreaterThanOrEqual(least);
          for (const w of words) {
            expect(overlaps(c, w), `${where}: ${c.label} covers ${w.label}`).toBe(false);
          }
        }
      }
    });

    test('swiping up moves to the next moment', async ({ page, browserName }) => {
      test.skip(
        browserName === 'webkit',
        'Playwright drives neither touch nor the wheel in mobile WebKit',
      );
      await page.clock.setFixedTime(FROZEN_NOW);
      await openMoment(page, ref, 2);
      if (browserName === 'chromium') {
        // A finger on the glass, through Chromium's own touch handling: down, up the screen, lift.
        const cdp = await page.context().newCDPSession(page);
        const x = phone.width / 2;
        const from = phone.height * 0.85;
        const to = phone.height * 0.1;
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x, y: from }],
        });
        for (let step = 1; step <= 12; step++) {
          const y = from + ((to - from) * step) / 12;
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x, y }],
          });
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        // Firefox has no touch emulation; the wheel scrolls the same snapping track.
        await page.mouse.move(phone.width / 2, phone.height / 2);
        await page.mouse.wheel(0, phone.height * 0.7);
      }
      await expect(page.locator('#moment-3')).toHaveClass(/is-active/);
      await expect(page).toHaveURL(/#3$/);
    });
  });
}

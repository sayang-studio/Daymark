// Visual snapshots of the deck, one per countdown layout.
import { FROZEN_NOW, LAYOUT_MOMENTS, openMoment } from '../support/deck';
import { expect, test } from '../support/fixtures';

// Snapshots of every countdown layout and the arrival state, with the browser's clock frozen,
// so the numbers on screen are the same on every run. No photographs: the warm gradient shows.

const SIZES = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

test.use({ reducedMotion: 'reduce' });

let ref = '';
test.beforeAll(async ({ browser, daymark }) => {
  const { Api } = await import('../support/api');
  const context = await browser.newContext({ baseURL: daymark.url });
  const api = new Api(context.request, daymark.url);
  await api.signIn();
  const deck = await api.createDeck({
    name: 'A year worth waiting for',
    access: 'link',
    slug: 'worth-waiting',
    order: 'manual',
    moments: LAYOUT_MOMENTS.map(({ name, ...moment }) => (void name, moment)),
  });
  ref = deck.slug ?? deck.id;
  await context.close();
});

for (const size of SIZES) {
  test.describe(`${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    LAYOUT_MOMENTS.forEach((moment, i) => {
      test(`${moment.name}`, async ({ page }) => {
        await page.clock.setFixedTime(FROZEN_NOW);
        await openMoment(page, ref, i + 1);
        await expect(page).toHaveScreenshot(`${moment.name}-${size.name}.png`);
      });
    });
  });
}

// M36: TV and kiosk mode. The owner finds the kiosk link and its pace in Share and access; a
// screen opens it with no controls, moves on by itself, answers a remote's keys, pauses, and
// keeps still under reduced motion. Access stays the deck's own.
import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';
import { hostPage } from '../support/host';

const MOMENTS = [
  { headline: 'Chasing the aurora', localDateTime: '2031-01-22T21:00' },
  { headline: 'Dog sledding at dawn', localDateTime: '2031-02-10T08:00' },
  { headline: 'The midnight sun', localDateTime: '2031-06-21T23:00' },
];

test('the owner finds the kiosk link and sets its pace', async ({ page, owner, browserName }) => {
  const deck = await owner.createDeck({
    name: unique('Northern lights'),
    access: 'link',
    moments: MOMENTS,
  });
  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share and access' });
  await expect(dialog.getByRole('heading', { name: 'On a TV or a wall' })).toBeVisible();
  await expect(dialog.getByLabel('Kiosk link')).toHaveValue(new RegExp(`/d/${deck.id}\\?kiosk$`));
  const pace = dialog.getByLabel('Next moment every');
  await expect(pace).toHaveValue('60');
  await pace.selectOption({ label: '15 seconds' });
  await expect.poll(async () => (await owner.deck(deck.id)).kioskSeconds).toBe(15);
  // Firefox's axe crashes in the share dialog now and then, on main too (m29.md, Later).
  if (browserName !== 'firefox') await expectNoSeriousA11yIssues(page);

  // One moment shared on its own has no kiosk: the TV shows the whole deck.
  await dialog.getByLabel('What to share').selectOption({ label: MOMENTS[0]?.headline ?? '' });
  await expect(dialog.getByRole('heading', { name: 'On a TV or a wall' })).toHaveCount(0);
});

test('a kiosk moves on by itself and answers a remote', async ({ browser, owner, daymark }) => {
  const deck = await owner.createDeck({
    name: unique('Northern lights'),
    access: 'link',
    moments: MOMENTS,
  });
  await owner.updateDeck(deck.id, { kioskSeconds: 15 });
  const context = await browser.newContext({ baseURL: daymark.url });
  const tv = await context.newPage();
  try {
    await tv.clock.install();
    await tv.goto(`/d/${deck.id}?kiosk`);
    const active = tv.locator('.dm-moment.is-active .dm-headline');
    await expect(active).toHaveText(MOMENTS[0]?.headline ?? '');
    // Nothing to press.
    for (const name of ['All moments', 'Next moment', 'Previous moment', 'Made with Daymark']) {
      await expect(tv.getByRole('button', { name })).toHaveCount(0);
      await expect(tv.getByRole('link', { name })).toHaveCount(0);
    }
    await expectNoSeriousA11yIssues(tv);

    await tv.clock.runFor(16_000);
    await expect(active).toHaveText(MOMENTS[1]?.headline ?? '');
    await tv.clock.runFor(15_000);
    await expect(active).toHaveText(MOMENTS[2]?.headline ?? '');
    // Past the last, the first again.
    await tv.clock.runFor(15_000);
    await expect(active).toHaveText(MOMENTS[0]?.headline ?? '');

    // A remote: right and left, and round from the first to the last.
    await tv.keyboard.press('ArrowRight');
    await expect(active).toHaveText(MOMENTS[1]?.headline ?? '');
    await tv.keyboard.press('ArrowLeft');
    await expect(active).toHaveText(MOMENTS[0]?.headline ?? '');
    await tv.keyboard.press('ArrowLeft');
    await expect(active).toHaveText(MOMENTS[2]?.headline ?? '');

    // OK pauses, and says so; pressed again, it moves on.
    await tv.keyboard.press('Enter');
    await expect(tv.getByRole('status').filter({ hasText: 'Paused' })).toBeVisible();
    await tv.clock.runFor(60_000);
    await expect(active).toHaveText(MOMENTS[2]?.headline ?? '');
    await tv.keyboard.press('Enter');
    await expect(tv.getByText('Paused')).toBeHidden();
    await tv.clock.runFor(16_000);
    await expect(active).toHaveText(MOMENTS[0]?.headline ?? '');
  } finally {
    await context.close();
  }
});

test('a kiosk keeps still under reduced motion', async ({ browser, owner, daymark }) => {
  const deck = await owner.createDeck({
    name: unique('Northern lights'),
    access: 'link',
    moments: MOMENTS,
  });
  const context = await browser.newContext({ baseURL: daymark.url, reducedMotion: 'reduce' });
  const tv = await context.newPage();
  try {
    await tv.goto(`/d/${deck.id}?kiosk`);
    const content = tv.locator('.dm-moment.is-active .dm-content');
    await expect(content).toBeVisible();
    const motion = await content.evaluate((el) => {
      const style = getComputedStyle(el);
      return { transition: style.transitionDuration, animation: style.animationName };
    });
    expect(motion.transition).toBe('0s');
    expect(motion.animation).toBe('none');
  } finally {
    await context.close();
  }
});

test('a kiosk opens only what the deck’s access allows', async ({ browser, owner, daymark }) => {
  const deck = await owner.createDeck({
    name: unique('Family only'),
    access: 'private',
    moments: MOMENTS,
  });
  const context = await browser.newContext({ baseURL: daymark.url });
  const tv = await context.newPage();
  try {
    const missing = await tv.goto(`/d/${deck.id}?kiosk`);
    expect(missing?.status()).toBe(404);
    await owner.updateDeck(deck.id, { access: 'password', password: 'northern skies' });
    await tv.goto(`/d/${deck.id}?kiosk`);
    await tv.getByLabel('Password').fill('northern skies');
    await tv.getByRole('button', { name: 'Open deck' }).click();
    await expect(tv).toHaveURL(new RegExp(`/d/${deck.id}\\?kiosk`));
    await expect(tv.locator('.dm-kiosk .dm-moment.is-active .dm-headline')).toHaveText(
      MOMENTS[0]?.headline ?? '',
    );
  } finally {
    await context.close();
  }
});

test('a kiosk of a deck shared by link fits in a dashboard on another site', async ({
  browser,
  owner,
  daymark,
}) => {
  const deck = await owner.createDeck({
    name: unique('Northern lights'),
    access: 'link',
    moments: MOMENTS,
  });
  const dashboard = await (await browser.newContext()).newPage();
  await hostPage(
    dashboard,
    `<iframe title="Kiosk" src="${daymark.url}/d/${deck.id}?kiosk"></iframe>`,
  );
  const kiosk = dashboard.frameLocator('iframe[title="Kiosk"]');
  await expect(kiosk.locator('.dm-moment.is-active .dm-headline')).toHaveText(
    MOMENTS[0]?.headline ?? '',
  );
  // The deck page itself, with its buttons, refuses frames: kiosk.test.ts checks its headers.
  await dashboard.context().close();
});

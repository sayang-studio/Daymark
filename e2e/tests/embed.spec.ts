// Embedding a moment on another website.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { Page } from '@playwright/test';

import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';
import { landscapePng } from '../support/images';

/**
 * Another website: a plain page served from a second local server, so it is another origin than
 * Daymark's. (A page Playwright answers itself counts as public, and browsers keep public pages
 * from framing a private address like the test server's.)
 */
async function hostPage(page: Page, body: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Our wedding</title></head><body><h1>Our wedding</h1>${body}</body></html>`;
  const server = createServer((_, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  page.context().on('close', () => server.close());
  await page.goto(`http://127.0.0.1:${String(port)}/`);
}

test('embed a moment on another website, from the share dialog', async ({
  page,
  owner,
  browser,
  daymark,
}) => {
  const deck = await owner.createDeck({
    name: unique('Lisbon'),
    moments: [
      { headline: 'Flight to Lisbon', localDateTime: '2031-03-12T07:00' },
      { headline: 'Fado night in Alfama', localDateTime: '2031-03-14T19:00' },
    ],
  });
  const fado = deck.events.find((e) => e.headline === 'Fado night in Alfama');
  if (!fado) throw new Error('No moment');

  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share and access' });
  await dialog.getByLabel('What to share').selectOption({ label: 'Fado night in Alfama' });
  await dialog.getByRole('button', { name: 'Embed on a website' }).click();
  await expect(dialog.getByLabel('Link', { exact: true })).toHaveCount(0);

  // A private deck doesn't embed: the preview shows what other websites would.
  const preview = dialog.frameLocator('iframe[title^="Preview of the embedded countdown"]');
  await expect(preview.getByText('This countdown isn’t available.')).toBeVisible();
  await expect(dialog.getByText(/Only an enabled deck shared by link/)).toBeVisible();

  await dialog.getByRole('radio', { name: /Anyone with the link\b(?! and)/ }).click();
  await expect(preview.getByRole('heading', { name: 'Fado night in Alfama' })).toBeVisible();
  await expect(dialog.getByText(/Only an enabled deck shared by link/)).toHaveCount(0);

  const code = dialog.getByLabel('Code to paste into your website');
  await expect(code).toHaveValue(
    new RegExp(`^<iframe src="${daymark.url}/e/${deck.id}/${fado.id}\\?size=card&amp;style=dark"`),
  );
  await dialog.getByRole('button', { name: 'Banner' }).click();
  await dialog.getByRole('button', { name: 'Light' }).click();
  await dialog.getByRole('button', { name: 'Script tag' }).click();
  await expect(code).toHaveValue(
    `<div data-daymark="${deck.id}/${fado.id}" data-size="banner" data-style="light" data-title="Countdown to Fado night in Alfama"></div>\n<script src="${daymark.url}/embed.js" async></script>`,
  );
  const snippet = await code.inputValue();
  await expectNoSeriousA11yIssues(page);
  await dialog.getByRole('button', { name: 'Done' }).click();

  // Pasted into another site, the script makes the iframe and the countdown runs.
  const guest = await (await browser.newContext()).newPage();
  await hostPage(guest, snippet);
  const frame = guest.frameLocator('iframe[title="Countdown to Fado night in Alfama"]');
  await expect(frame.getByRole('heading', { name: 'Fado night in Alfama' })).toBeVisible();
  const seconds = frame.locator('[data-cd="s"]');
  const first = await seconds.textContent();
  await expect.poll(() => seconds.textContent(), { timeout: 4000 }).not.toBe(first);
  const open = frame.getByRole('link', { name: /Open the countdown/ });
  await expect(open).toHaveAttribute('href', `${daymark.url}/d/${deck.id}/${fado.id}`);
  await expect(open).toHaveAttribute('target', '_blank');
  const box = await guest.locator('iframe').boundingBox();
  expect(box?.width).toBeCloseTo(728, 0);
  expect(box?.height).toBeCloseTo(120, 0);
  await guest.context().close();
});

test('an embed shows nothing of a password deck, and reads well', async ({
  page,
  owner,
  daymark,
}) => {
  const locked = await owner.createDeck({
    name: unique('Surprise'),
    access: 'password',
    password: 'confetti',
    moments: [{ headline: 'The surprise party', localDateTime: '2031-06-01T18:00' }],
  });
  const open = await owner.createDeck({
    name: unique('Summer'),
    access: 'link',
    moments: [{ headline: 'Midsummer by the lake', localDateTime: '2031-06-21T18:00' }],
  });
  const source = await owner.uploadImage('lake.png', 'image/png', await landscapePng());
  await owner.updateEvent(open.id, open.events[0]?.id ?? '', { images: [{ source }] });
  const at = (deck: typeof open) => `${daymark.url}/e/${deck.id}/${deck.events[0]?.id ?? ''}`;
  await hostPage(
    page,
    `<iframe src="${at(locked)}" title="Locked" width="400" height="300"></iframe>
<iframe src="${at(open)}?size=square&style=light" title="Open" width="320" height="320"></iframe>`,
  );
  const lockedFrame = page.frameLocator('iframe[title="Locked"]');
  await expect(lockedFrame.getByText('This countdown isn’t available.')).toBeVisible();
  await expect(lockedFrame.getByText('The surprise party')).toHaveCount(0);
  await expect(
    page
      .frameLocator('iframe[title="Open"]')
      .getByRole('heading', { name: 'Midsummer by the lake' }),
  ).toBeVisible();

  await page.goto(`${at(open)}?size=card&style=dark`);
  await expectNoSeriousA11yIssues(page);
  await page.goto(`${at(open)}?size=banner&style=light`);
  await expectNoSeriousA11yIssues(page);

  // The photograph drifts, and stands still for visitors who ask for less motion.
  const photo = page.locator('.dm-embed-photo img');
  const animation = () => photo.evaluate((img) => getComputedStyle(img).animationName);
  expect(await animation()).toBe('dm-embed-drift');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await animation()).toBe('none');
});

test('a light embed with a long headline keeps its link inside the frame', async ({
  page,
  owner,
  daymark,
}) => {
  const deck = await owner.createDeck({
    name: unique('Reunion'),
    access: 'link',
    moments: [
      {
        headline: 'A very long headline for the big family reunion by the sea in the summer house',
        eyebrow: 'The whole family',
        localDateTime: '2031-07-01T18:00',
      },
    ],
  });
  const source = await owner.uploadImage('lake.png', 'image/png', await landscapePng());
  await owner.updateEvent(deck.id, deck.events[0]?.id ?? '', { images: [{ source }] });
  for (const [size, width, height] of [
    ['card', 400, 300],
    ['square', 320, 320],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(
      `${daymark.url}/e/${deck.id}/${deck.events[0]?.id ?? ''}?size=${size}&style=light`,
    );
    const link = page.getByRole('link', { name: /Open the countdown/ });
    await expect(link).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.dm-embed-photo img')).toBeVisible();
  }
});

// Video backgrounds (M27): an owner adds a clip in the editor; visitors see it play muted over its
// poster, can pause it, and see only the still when they prefer less motion.
import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';
import { testClip } from '../support/images';

const clip = testClip();

test.skip(!clip, 'needs ffmpeg on this machine');

test('add a video in the editor; visitors see it play and may pause it', async ({
  page,
  owner,
}) => {
  const deck = await owner.createDeck({
    name: unique('Summer by the sea'),
    access: 'link',
    moments: [{ headline: 'Ferry to the islands', localDateTime: '2031-07-01T09:00' }],
  });
  await page.goto(`/app/decks/${deck.id}`);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add a video or Live Photo' }).click();
  await (
    await chooser
  ).setFiles([{ name: 'waves.mp4', mimeType: 'video/mp4', buffer: clip ?? Buffer.from('') }]);
  const tile = page.getByRole('button', { name: /^Video 1, Loop · 3 s\. Edit details$/ });
  await expect(tile).toBeVisible({ timeout: 30_000 });
  await expect(tile).toContainText('Loop · 3 s');
  await expect(page.getByRole('status').filter({ hasText: 'All changes saved' })).toBeVisible();
  await expectNoSeriousA11yIssues(page);

  // Its details offer to play it once instead.
  await tile.click();
  const dialog = page.getByRole('dialog', { name: 'Video details' });
  await expect(dialog.getByRole('button', { name: 'On a loop' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.goto(`/d/${deck.id}`);
  const video = page.locator('.dm-moment.is-active video.dm-video');
  await expect(video).toHaveJSProperty('muted', true);
  // The script gave it its sources; it plays where the browser has a codec for one of them.
  await expect(video.locator('source').first()).toHaveAttribute(
    'src',
    /\/media\/.+\?f=(webm|mp4)&w=960$/,
  );
  const playable = await video.evaluate((v: HTMLVideoElement) =>
    [...v.querySelectorAll('source')].some((s) => v.canPlayType(s.type) !== ''),
  );
  const pause = page.getByRole('button', { name: 'Pause the background video' });
  if (playable) {
    await expect(page.locator('.dm-moment.is-active .dm-slide.is-playing')).toHaveCount(1);
    await pause.click();
    await expect(page.getByRole('button', { name: 'Play the background video' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(video).toHaveJSProperty('paused', true);
  }
  await expect(page.getByRole('button', { name: /the background video$/ })).toBeVisible();
});

test('under reduced motion a video moment shows only its still', async ({
  page,
  owner,
  daymark,
}) => {
  const res = await page.request.post('/api/videos', {
    headers: { origin: daymark.url },
    multipart: {
      file: { name: 'waves.mp4', mimeType: 'video/mp4', buffer: clip ?? Buffer.from('') },
    },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const uploaded = (await res.json()) as { source: unknown; video: unknown };
  const deck = await owner.createDeck({
    name: unique('Quiet harbour'),
    access: 'link',
    moments: [{ headline: 'Harbour at dusk', localDateTime: '2031-07-01T09:00' }],
  });
  await owner.updateEvent(deck.id, deck.events[0]?.id ?? '', {
    images: [{ source: uploaded.source, video: uploaded.video }],
  });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/d/${deck.id}`);
  await expect(page.locator('.dm-moment.is-active .dm-slide img')).toBeVisible();
  const video = page.locator('.dm-moment.is-active video.dm-video');
  await expect(video).toBeHidden();
  // Nothing was asked of the server for it.
  await expect(video.locator('source[src]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /the background video$/ })).toBeHidden();
});

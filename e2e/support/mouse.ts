// Drag and drop with a real mouse, as a person does it.
import type { Locator, Page } from '@playwright/test';

/**
 * Drags `source` onto `target` with the mouse, as a person would: press, move a little so the
 * browser starts a native drag, travel in steps, release. No synthetic drag events.
 */
export async function mouseDrag(page: Page, source: Locator, target: Locator): Promise<void> {
  await source.scrollIntoViewIfNeeded();
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  const view = page.viewportSize();
  const inView = (box: typeof from) =>
    !!box && !!view && box.y >= 0 && box.y + box.height <= view.height;
  // Not every browser scrolls while dragging; a test makes room instead.
  if (!inView(from) || !inView(to)) throw new Error('Both ends of the drag must be in view');
  if (!from || !to) throw new Error('unreachable');
  const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const end = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 8, start.y + 8, { steps: 4 });
  await page.mouse.move(end.x, end.y, { steps: 12 });
  // Rest over the target as a hand does: WebKit sends dragover on a timer, and drops only where
  // the last one was accepted.
  await page.waitForTimeout(100);
  await page.mouse.move(end.x + 1, end.y + 1);
  await page.waitForTimeout(100);
  await page.mouse.up();
}

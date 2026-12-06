// M24: a member's reminders in deck settings and on a moment, and the bell visitors of a deck
// shared by link use. Real notifications need a browser's push service and a permission prompt,
// so they are an open check for a phone; this covers the screens and what gets saved.
import type { Browser, Page } from '@playwright/test';

import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';

async function visitor(browser: Browser, baseURL: string): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  return context.newPage();
}

test('a member chooses their reminders for the deck and for one moment', async ({
  page,
  owner,
  browserName,
}) => {
  const deck = await owner.createDeck({
    name: unique('Winter'),
    moments: [
      {
        headline: 'Mira turns 7',
        localDateTime: '2031-02-14T15:00',
        timeZone: 'Europe/Copenhagen',
      },
    ],
  });
  await page.addInitScript(() => localStorage.setItem('daymark.editor-tips', 'seen'));
  await page.goto(`/app/decks/${deck.id}`);

  await page.getByRole('button', { name: 'Deck settings' }).click();
  let dialog = page.getByRole('dialog', { name: 'Deck settings' });
  const section = dialog.getByRole('group', { name: 'Your reminders' });
  await section.getByRole('checkbox', { name: 'A week' }).check();
  await expect(section.getByRole('checkbox', { name: 'A week' })).toBeChecked();
  await section.getByRole('checkbox', { name: 'On the day' }).check();
  await expect(
    section.getByText('No visitors get reminders for this deck by its link.'),
  ).toBeVisible();
  // No mail on this server and no device yet: nothing would arrive, and it says so (M46).
  await expect(section.getByRole('status')).toHaveText(/These reminders can’t reach you yet/);
  // Firefox crashes inside axe in deck settings now and then (m29.md, Later).
  if (browserName !== 'firefox') await expectNoSeriousA11yIssues(page);
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Saved as it changed, apart from the form around it.
  await page.getByRole('button', { name: 'Deck settings' }).click();
  dialog = page.getByRole('dialog', { name: 'Deck settings' });
  await expect(dialog.getByRole('checkbox', { name: 'A week' })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'On the day' })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'A month' })).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  const moment = page.getByRole('group', { name: 'Remind me of this moment' });
  await expect(
    moment.getByText(/Like the deck: a week, on the day before, at 09:00/),
  ).toBeVisible();
  await moment.getByRole('button', { name: 'Choose' }).click();
  await moment.getByRole('checkbox', { name: 'A month' }).check();
  await expect(moment.getByRole('checkbox', { name: 'A month' })).toBeChecked();
  await moment.getByRole('button', { name: 'Never' }).click();
  await expect(moment.getByText('No reminders of this moment for you.')).toBeVisible();

  await page.reload();
  await expect(
    page
      .getByRole('group', { name: 'Remind me of this moment' })
      .getByRole('button', { name: 'Never' }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('visitors of a deck shared by link get a bell; other decks have none', async ({
  owner,
  browser,
  daymark,
}) => {
  const shared = await owner.createDeck({
    name: unique('Cabin'),
    access: 'link',
    moments: [
      { headline: 'Snow on the pines', localDateTime: '2031-01-15T16:00' },
      { headline: 'Sauna night', localDateTime: '2031-01-16T19:00' },
    ],
  });
  const gated = await owner.createDeck({
    name: unique('Party'),
    access: 'password',
    password: 'confetti cake',
    moments: [{ headline: 'Cake', localDateTime: '2031-03-01T15:00' }],
  });
  const guest = await visitor(browser, daymark.url);

  await guest.goto(`/d/${shared.id}`);
  await guest.getByRole('button', { name: 'Remind me' }).click();
  const sheet = guest.getByRole('dialog', { name: 'Remind me' });
  await expect(sheet.getByRole('checkbox', { name: 'A week before' })).toBeChecked();
  await expect(sheet.getByRole('checkbox', { name: 'A day before' })).toBeChecked();
  await expect(sheet.getByRole('radio', { name: 'Snow on the pines' })).toBeChecked();
  await expect(sheet.getByRole('radio', { name: 'Every moment in this deck' })).toBeVisible();
  // This test server sends no mail.
  await expect(sheet.getByLabel('Or email me')).toHaveCount(0);
  await expectNoSeriousA11yIssues(guest);

  // Nothing chosen: nothing asked of the browser.
  await sheet.getByRole('checkbox', { name: 'A week before' }).uncheck();
  await sheet.getByRole('checkbox', { name: 'A day before' }).uncheck();
  const notify = sheet.getByRole('button', { name: /Notify this device/ });
  if (await notify.isVisible()) {
    await notify.click();
    await expect(sheet.getByText('Choose when to be reminded.')).toBeVisible();
  }
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();

  await guest.goto(`/d/${gated.id}`);
  await guest.getByLabel('Password').fill('confetti cake');
  await guest.getByRole('button', { name: 'Open deck' }).click();
  await expect(guest.getByRole('heading', { name: 'Cake' })).toBeVisible();
  await expect(guest.getByRole('button', { name: 'Remind me' })).toHaveCount(0);
  await guest.context().close();
});

test('a reminder link that isn’t one opens a quiet page', async ({ page }) => {
  const res = await page.goto('/r/not-a-reminder.abc');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'No reminders here' })).toBeVisible();
  await expectNoSeriousA11yIssues(page);
});

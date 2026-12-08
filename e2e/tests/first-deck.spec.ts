// A new owner's first deck, the empty states and templates.
import { test as base, expect, type Page } from '@playwright/test';

import { expectNoSeriousA11yIssues } from '../support/axe';
import { landscapePng } from '../support/images';
import { startDaymark, type Daymark } from '../support/server';

// The first five minutes (M18), on a server of its own: it starts with no account, no deck and
// an empty image library.
const test = base.extend<{ fresh: Daymark }>({
  fresh: async ({}, use) => {
    const daymark = await startDaymark({ owner: false });
    await use(daymark);
    await daymark.stop();
  },
});

async function signUp(page: Page, url: string) {
  await page.goto(`${url}/app`);
  await page.getByLabel('Your name').fill('Juno Marsh');
  await page.getByLabel('Email').fill('juno@example.test');
  await page.getByLabel('Password').fill('a long fictional passphrase');
  await page.getByRole('button', { name: 'Create account' }).click();
}

type Saved = {
  id: string;
  name: string;
  theme: Record<string, unknown>;
  events: {
    headline: string;
    localDateTime: string;
    timeZone: string;
    repeat?: { every: string };
    images: { source: { kind: string; key: string } }[];
  }[];
};

test('a new owner makes a first deck in three steps and lands in its preview', async ({
  page,
  fresh,
}) => {
  await signUp(page, fresh.url);
  await expect(
    page.getByRole('heading', { name: 'What are you looking forward to?' }),
  ).toBeVisible();
  await expectNoSeriousA11yIssues(page);

  // An empty headline can't go on; an idea fills one in and picks the theme.
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('alert')).toHaveText('Write what you’re looking forward to.');
  await page.getByRole('button', { name: 'A trip' }).click();
  await expect(page.getByRole('button', { name: 'A trip' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByLabel('Give it a headline')).toHaveValue('A week of sun in Lisbon');
  await page.getByLabel('Give it a headline').fill('Island hopping with Mira');
  await page.getByRole('button', { name: 'Next' }).click();

  await expect(page.getByRole('heading', { name: 'When is it?' })).toBeFocused();
  await page.getByLabel('Date').fill('2031-05-01');
  await page.getByLabel('Time', { exact: true }).fill('08:15');
  await page.getByLabel('Time zone').selectOption('Europe/Athens');
  await expect(page.getByText('reaches zero at 08:15 in Athens')).toBeVisible();
  await expectNoSeriousA11yIssues(page);
  await page.getByRole('button', { name: 'Next' }).click();

  // The library is empty, so the last step offers an upload or nothing.
  await expect(page.getByRole('heading', { name: 'Choose a picture' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Upload my own' })).toBeVisible();
  await expectNoSeriousA11yIssues(page);
  await page.getByRole('button', { name: 'Make my deck' }).click();

  await expect(page.locator('.editor-title .name')).toHaveText('Island hopping with Mira');
  await expect(page).toHaveURL(/\/app\/decks\/[^/?]+$/);
  await expect(page.getByRole('status').filter({ hasText: 'Your deck is ready' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Live preview' })).toBeVisible();

  const decks = (await (await page.request.get(`${fresh.url}/api/decks`)).json()) as Saved[];
  expect(decks).toHaveLength(1);
  expect(decks[0]).toMatchObject({
    name: 'Island hopping with Mira',
    theme: { preset: 'summer' },
    events: [
      {
        headline: 'Island hopping with Mira',
        localDateTime: '2031-05-01T08:15',
        timeZone: 'Europe/Athens',
        images: [],
      },
    ],
  });

  // The editor's tips show once; Got it puts them away for good in this browser.
  const tips = page.getByRole('region', { name: 'Tips for the editor' });
  await expect(tips).toBeVisible();
  await expectNoSeriousA11yIssues(page);
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(tips).toBeHidden();
  await page.reload();
  await expect(page.getByLabel('Headline')).toHaveValue('Island hopping with Mira');
  await expect(tips).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Your deck is ready' })).toBeHidden();
});

test('the empty dashboard and library say what to do, and a template fills a deck', async ({
  page,
  fresh,
}) => {
  await signUp(page, fresh.url);
  await page.getByRole('link', { name: 'Skip, take me to my decks' }).click();
  await expect(page.getByRole('heading', { name: 'Nothing to count down to yet' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Make my first deck' })).toHaveAttribute(
    'href',
    '/app/start',
  );
  await expectNoSeriousA11yIssues(page);

  // The first account is an admin, with an empty library to fill.
  await page.getByRole('link', { name: 'Library' }).click();
  await expect(page.getByRole('heading', { name: 'No pictures yet' })).toBeVisible();
  await expectNoSeriousA11yIssues(page);
  await page.getByRole('button', { name: 'New collection' }).click();
  await page.getByRole('dialog', { name: 'New collection' }).getByLabel('Name').fill('Holidays');
  await page.getByRole('button', { name: 'Make collection' }).click();
  await expect(page.getByRole('heading', { name: 'Holidays' })).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add images to Holidays' }).click();
  await (
    await chooser
  ).setFiles({ name: 'tree.png', mimeType: 'image/png', buffer: await landscapePng() });
  await expect(page.getByText('1 image', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No pictures yet' })).toBeHidden();
  const [picture] = (await (await page.request.get(`${fresh.url}/api/library`)).json()) as {
    id: string;
    key: string;
  }[];
  await page.request.patch(`${fresh.url}/api/library/${picture?.id ?? ''}`, {
    headers: { origin: fresh.url },
    data: { alt: 'A christmas tree by the window' },
  });

  await page.getByRole('link', { name: 'Decks' }).click();
  await page.getByRole('button', { name: 'start from a template' }).click();
  const dialog = page.getByRole('dialog', { name: 'New deck' });
  await expect(dialog.getByRole('radio', { name: /A trip/ })).toBeChecked();
  await dialog.getByRole('radio', { name: /The holidays/ }).check();
  await expect(dialog.getByLabel('What is it for?')).toHaveAttribute('placeholder', 'The holidays');
  await expect(dialog.getByText('Comes with 3 moments, the Winter theme')).toBeVisible();
  await expectNoSeriousA11yIssues(page);
  await dialog.getByRole('button', { name: 'Create deck' }).click();

  await expect(page.locator('.editor-title .name')).toHaveText('The holidays');
  const list = page.getByRole('region', { name: 'Moments' }).getByRole('listitem');
  await expect(list).toHaveCount(3);

  const decks = (await (await page.request.get(`${fresh.url}/api/decks`)).json()) as Saved[];
  const holidays = decks.find((d) => d.name === 'The holidays');
  expect(holidays?.theme).toEqual({ preset: 'winter' });
  expect(holidays?.events.every((e) => e.repeat?.every === 'year')).toBe(true);
  const tree = holidays?.events.find((e) => e.headline === 'The tree goes up');
  expect(tree?.images[0]?.source).toEqual({ kind: 'library', key: picture?.key });
});

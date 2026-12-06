// M39: import moments from a list of birthdays into a new deck, and from a calendar file into a
// deck being edited, choosing what comes in. Names and dates are made up.
import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';

const BIRTHDAYS = [
  'Name,Birthday',
  'Noor Vale,1991-04-02',
  'Teo Marsh,--09-17',
  'Isa Quill,1988-11-30',
].join('\n');

const CALENDAR = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:harbour',
  'SUMMARY:Harbour swim',
  'DTSTART;TZID=Europe/Oslo:20310514T091500',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:lantern',
  'SUMMARY:Lantern festival',
  'LOCATION:Old town',
  'DTSTART:20310601T170000Z',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

test('birthdays from a CSV become a new deck of yearly moments', async ({ page, owner }) => {
  const name = unique('Birthdays');
  await page.goto('/app');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Import moments' });
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose a file' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'friends.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(BIRTHDAYS),
  });
  await expect(dialog.getByRole('heading', { name: 'Choose what to bring in' })).toBeVisible();
  await expect(dialog.getByText(/^Noor Vale turns \d+$/)).toBeVisible();
  await expect(dialog.getByText('Teo Marsh’s birthday')).toBeVisible();
  await expectNoSeriousA11yIssues(page);

  await dialog.getByRole('checkbox', { name: /Isa Quill/ }).uncheck();
  await dialog.getByLabel('Name of the new deck').fill(name);
  await dialog.getByRole('button', { name: 'Add 2 moments' }).click();
  await expect(page).toHaveURL(/\/app\/decks\//);

  const made = (await owner.decks()).find((d) => d.name === name);
  const deck = (await owner.deck(made?.id ?? '')) as unknown as {
    events: { headline: string; localDateTime: string; repeat?: unknown }[];
  };
  expect(deck.events.map((e) => [e.headline, e.localDateTime, e.repeat]).sort()).toEqual([
    ['Noor Vale turns {years}', '1991-04-02T00:00', { every: 'year', startYear: 1991 }],
    ['Teo Marsh’s birthday', expect.stringMatching(/^\d{4}-09-17T00:00$/), { every: 'year' }],
  ]);
});

test('a calendar file adds to the deck being edited, leaving out what it holds', async ({
  page,
  owner,
}) => {
  const deck = await owner.createDeck({
    name: unique('Summer'),
    moments: [
      { headline: 'Harbour swim', localDateTime: '2031-05-14T10:00', timeZone: 'Europe/Oslo' },
    ],
  });
  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Import moments' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Import moments' });
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose a file' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'summer.ics',
    mimeType: 'text/calendar',
    buffer: Buffer.from(CALENDAR),
  });
  const swim = dialog.getByRole('checkbox', { name: /Harbour swim/ });
  await expect(swim).not.toBeChecked();
  await expect(dialog.getByText('Already in this deck')).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /Lantern festival/ })).toBeChecked();
  await expect(dialog.getByText(/Europe\/Oslo/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Add 1 moment' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Lantern festival/ }).first()).toBeVisible();

  const after = (await owner.deck(deck.id)) as unknown as {
    events: { headline: string; eyebrow?: string }[];
  };
  expect(after.events.map((e) => [e.headline, e.eyebrow])).toEqual([
    ['Harbour swim', undefined],
    ['Lantern festival', 'Old town'],
  ]);
});

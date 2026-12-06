// The landing page's screenshots (M40), taken from this test's own Daymark seeded with fictional
// decks, never from a live one. Skipped unless asked for, as it rewrites checked-in pictures:
//   DAYMARK_SCREENS=1 pnpm --filter @daymark/e2e e2e --project=chromium tests/screens.spec.ts
// The photographs are the drawn pictures in apps/server/landing (the library-images skill).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, Page } from '@playwright/test';
import sharp from 'sharp';

import type { Api } from '../support/api';
import { expect, test } from '../support/fixtures';

const LANDING = join(import.meta.dirname, '../../apps/server/landing');
const OUT = join(LANDING, 'screens');

test.skip(!process.env.DAYMARK_SCREENS, 'Set DAYMARK_SCREENS=1 to take the landing screenshots');
// Serial, on this worker's fresh Daymark, so the decks can keep plain names.
test.describe.configure({ mode: 'serial' });

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

/** Saves the page as WebP, no wider than `width`, small enough to load lazily on the landing page. */
async function save(page: Page, name: string, width: number) {
  const png = await page.screenshot();
  await sharp(png)
    .resize({ width, withoutEnlargement: true })
    .webp({ quality: 74 })
    .toFile(join(OUT, `${name}.webp`));
}

async function photo(owner: Api, name: string, alt: string) {
  const source = await owner.uploadImage(
    `${name}.webp`,
    'image/webp',
    readFileSync(join(LANDING, `${name}.webp`)),
  );
  return { source, alt };
}

/** A visitor's page: no cookies, a fixed clock, and the given size. */
async function visitor(browser: Browser, url: string, size: typeof DESKTOP, at: Date) {
  const context = await browser.newContext({
    baseURL: url,
    viewport: size,
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await page.clock.install({ time: at });
  return page;
}

/** A zone where it is about noon now, so the day's programme is under way (as in day.spec.ts). */
function noonZone(now = new Date()) {
  const offset = Math.min(14, Math.max(-12, 12 - now.getUTCHours()));
  const zone = offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${String(Math.abs(offset))}`;
  const local = new Date(now.getTime() + offset * 3_600_000).toISOString();
  return { zone, date: local.slice(0, 10), hour: Number(local.slice(11, 13)) };
}
const hh = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

const AT = new Date('2026-11-02T10:00:00Z');

test('a deck on a desktop, and the editor', async ({ owner, browser, daymark, page }) => {
  const deck = await owner.createDeck({
    name: 'A week of sun',
    access: 'link',
    theme: { preset: 'coast' },
    moments: [
      {
        headline: 'A week of sun in Lisbon',
        eyebrow: 'Aalborg · to Lisbon',
        localDateTime: '2027-01-14T07:40',
        timeZone: 'Europe/Copenhagen',
        route: { from: 'AAL', to: 'LIS' },
      },
      {
        headline: 'Ida turns {years}',
        eyebrow: 'Birthday',
        localDateTime: '1997-03-02T15:00',
        timeZone: 'Europe/Copenhagen',
      },
    ],
  });
  const [trip, birthday] = deck.events;
  await owner.updateEvent(deck.id, trip?.id ?? '', {
    images: [await photo(owner, 'ocean-sunset', 'The sun low over a calm sea')],
  });
  await owner.updateEvent(deck.id, birthday?.id ?? '', {
    repeat: { every: 'year', startYear: 1997 },
    images: [await photo(owner, 'birthday-cake', 'A birthday cake with candles')],
  });

  const guest = await visitor(browser, daymark.url, DESKTOP, AT);
  await guest.goto(`/d/${deck.id}`);
  await expect(guest.getByText('A week of sun in Lisbon').first()).toBeVisible();
  await guest.waitForLoadState('networkidle');
  await save(guest, 'deck-desktop', 1200);
  await guest.context().close();

  await page.setViewportSize(DESKTOP);
  await page.goto(`/app/decks/${deck.id}`);
  await expect(page.getByLabel('Headline')).toHaveValue('A week of sun in Lisbon');
  await page.getByRole('button', { name: 'Got it' }).click();
  await page.waitForLoadState('networkidle');
  await save(page, 'editor-desktop', 1200);

  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const share = page.getByRole('dialog', { name: 'Share and access' });
  await expect(share.getByRole('heading', { name: 'On a TV or a wall' })).toBeVisible();
  await save(page, 'share-desktop', 1200);
});

test('the day itself and a surprise, on a phone', async ({ owner, browser, daymark }) => {
  const { zone, date, hour } = noonZone();
  const wedding = await owner.createDeck({
    name: 'Sofie and Malik',
    access: 'link',
    theme: { preset: 'quiet' },
    moments: [
      {
        headline: 'Sofie and Malik say yes',
        eyebrow: 'Skagen · the big day',
        localDateTime: `${date}T${hh(hour - 2)}`,
        timeZone: zone,
      },
    ],
  });
  await owner.updateEvent(wedding.id, wedding.events[0]?.id ?? '', {
    images: [await photo(owner, 'wedding-rings', 'Two rings on a soft cloth')],
    programme: {
      items: [
        { id: 'p0', time: hh(hour - 2), title: 'Guests arrive', place: 'The dunes' },
        { id: 'p1', time: hh(hour - 1), title: 'The ceremony', place: 'The old chapel' },
        { id: 'p2', time: hh(hour + 1), title: 'Dinner by the sea' },
        { id: 'p3', time: hh(hour + 4), title: 'First dance' },
      ],
    },
  });
  const day = await visitor(browser, daymark.url, PHONE, new Date());
  await day.goto(`/d/${wedding.id}`);
  await expect(day.locator('section.dm-moment').first()).toHaveAttribute('data-state', 'day');
  await day.waitForLoadState('networkidle');
  await save(day, 'day-phone', 780);
  await day.context().close();

  const advent = await owner.createDeck({
    name: 'Advent',
    access: 'link',
    theme: { preset: 'winter' },
    moments: [
      {
        headline: 'Sledging on the long hill',
        eyebrow: 'Door 17',
        localDateTime: '2031-12-17T10:00',
        timeZone: 'Europe/Copenhagen',
        reveal: { localDateTime: '2031-12-17T07:00', timeZone: 'Europe/Copenhagen' },
      },
    ],
  });
  await owner.updateEvent(advent.id, advent.events[0]?.id ?? '', {
    images: [await photo(owner, 'christmas-cabin', 'A snowy cabin with lit windows')],
  });
  const surprise = await visitor(browser, daymark.url, PHONE, new Date('2031-12-10T09:00:00Z'));
  await surprise.goto(`/d/${advent.id}`);
  await expect(surprise.getByRole('heading', { name: /Revealed on/ })).toBeVisible();
  await surprise.waitForLoadState('networkidle');
  await save(surprise, 'reveal-phone', 780);
  await surprise.context().close();
});

test('a deck on a TV', async ({ owner, browser, daymark }) => {
  const deck = await owner.createDeck({
    name: 'Northern lights',
    access: 'link',
    theme: { preset: 'winter' },
    moments: [
      {
        headline: 'Chasing the aurora',
        eyebrow: 'Tromsø · four nights north',
        localDateTime: '2027-02-12T21:00',
        timeZone: 'Europe/Oslo',
      },
    ],
  });
  await owner.updateEvent(deck.id, deck.events[0]?.id ?? '', {
    images: [await photo(owner, 'aurora-lake', 'Green light over a still lake')],
  });
  const tv = await visitor(browser, daymark.url, { width: 1920, height: 1080 }, AT);
  await tv.goto(`/d/${deck.id}?kiosk`);
  await expect(tv.getByText('Chasing the aurora').first()).toBeVisible();
  await tv.waitForLoadState('networkidle');
  await save(tv, 'tv', 1200);
  await tv.context().close();
});

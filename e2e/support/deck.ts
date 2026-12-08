// A deck for the visual snapshots: a frozen clock, one moment per layout, and opening a moment.
import { expect, type Page } from '@playwright/test';

import type { Moment } from './api';

/** The clock every snapshot sees, long after the arrived moment and long before the rest. */
export const FROZEN_NOW = new Date('2027-03-01T10:00:00Z');

/** One moment per countdown layout (M11), and one that has arrived. */
export const LAYOUT_MOMENTS: (Moment & { name: string })[] = [
  {
    name: 'arrival',
    headline: 'The day we moved in',
    eyebrow: 'Ribe · Spring',
    localDateTime: '2020-04-01T12:00',
    timeZone: 'Europe/Copenhagen',
    arrivalText: 'Welcome home',
  },
  {
    name: 'full',
    headline: 'Wedding in the orchard',
    eyebrow: 'Skagen · Midsummer',
    localDateTime: '2031-06-21T16:00',
    timeZone: 'Europe/Copenhagen',
    theme: { countdown: 'full' },
  },
  {
    name: 'days',
    headline: 'First day of school',
    localDateTime: '2031-08-11T08:00',
    timeZone: 'Europe/Copenhagen',
    theme: { countdown: 'days' },
  },
  {
    name: 'split',
    headline: 'Flight to Lisbon',
    eyebrow: 'Gate B7',
    localDateTime: '2031-09-03T06:40',
    timeZone: 'Europe/Copenhagen',
    route: { from: 'AAL', via: 'AMS', to: 'LIS' },
    theme: { countdown: 'split' },
  },
  {
    name: 'words',
    headline: 'Grandpa turns eighty',
    localDateTime: '2031-10-14T18:00',
    timeZone: 'Europe/Copenhagen',
    theme: { countdown: 'words' },
  },
  {
    name: 'quiet',
    headline: 'Northern lights, at last',
    localDateTime: '2031-12-01T22:00',
    timeZone: 'Europe/Oslo',
    theme: { countdown: 'quiet' },
  },
];

/** Opens moment `n` (from 1) of a public deck and waits until it is in place with its fonts. */
export async function openMoment(page: Page, ref: string, n: number): Promise<void> {
  await page.goto(`/d/${ref}#${String(n)}`);
  const moment = page.locator(`#moment-${String(n)}`);
  // Generous: emulated runners (the Linux snapshot image on Apple silicon) start slowly.
  await expect(moment).toHaveClass(/is-active/, { timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  // The scroll snapped to the moment: its top is the track's top.
  await expect
    .poll(() => moment.evaluate((el) => Math.round(el.getBoundingClientRect().top)), {
      timeout: 20_000,
    })
    .toBe(0);
}

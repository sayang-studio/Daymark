// The sign-in screens, and the public pages' first screen, on a laptop: a window about 1280 to
// 1512 px wide and only 720 to 860 px high shows them whole, the picture's words included.
// `DAYMARK_SHOTS=<folder>` also saves a screenshot of each.
import { join } from 'node:path';

import type { Page } from '@playwright/test';

import { expect, test } from '../support/fixtures';

const LAPTOPS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 800 },
  { width: 1512, height: 860 },
  // Narrower than the form and the picture ask for side by side on a tall screen.
  { width: 1000, height: 750 },
  { width: 900, height: 720 },
] as const;

const INSTANCE = {
  mode: 'multi-user',
  signUp: 'closed',
  mail: true,
  providers: ['google', 'facebook', 'github'],
  magicLink: true,
  signUpDomains: false,
  photos: [],
  video: false,
  mcp: false,
  guestBooks: false,
  guestPhotos: false,
};

type Screen = {
  name: string;
  path: string;
  instance?: Partial<typeof INSTANCE>;
  invite?: unknown;
  /** The last thing on the screen: when it fits, everything does. */
  last: string | RegExp;
  open?: (page: Page) => Promise<void>;
};

const SCREENS: Screen[] = [
  // Every way in at once, with the note about invitations: the fullest sign-in there is.
  { name: 'sign-in', path: '/app/', last: /New accounts are by invitation/ },
  {
    name: 'sign-in-two-providers',
    path: '/app/',
    instance: { providers: ['google', 'facebook'], magicLink: false },
    // Few enough for one per line, each with its whole name.
    open: async (page) => {
      for (const verb of await page.locator('.signin-verb').all()) {
        expect((await verb.boundingBox())?.width).toBeGreaterThan(1);
      }
    },
    last: /New accounts are by invitation/,
  },
  {
    name: 'sign-in-password',
    path: '/app/',
    open: (page) => page.getByRole('button', { name: 'Use a password instead' }).click(),
    last: /New accounts are by invitation/,
  },
  {
    name: 'sign-in-open',
    path: '/app/',
    instance: { signUp: 'open' },
    last: 'Create an account',
  },
  {
    name: 'sign-in-single',
    path: '/app/',
    instance: { mode: 'single-owner', providers: [], magicLink: false, mail: false },
    last: 'Keep me signed in on this device',
  },
  {
    name: 'sign-up',
    path: '/app/',
    instance: { signUp: 'open' },
    open: (page) => page.getByRole('button', { name: 'Create an account' }).click(),
    last: 'Already have an account?',
  },
  {
    name: 'first-account',
    path: '/app/',
    instance: { signUp: 'setup', providers: [], magicLink: false },
    last: 'Create account',
  },
  {
    name: 'invitation',
    path: '/app/invite/a-fictional-token',
    invite: { email: null, deck: null },
    last: 'Back to sign in',
  },
  {
    name: 'deck-invitation',
    path: '/app/invite/a-fictional-token',
    invite: {
      email: null,
      deck: { id: 'd1', name: 'Seven days in Lisbon', role: 'editor', invitedBy: 'Ada Lindqvist' },
    },
    last: 'Already have an account?',
  },
  { name: 'forgot-password', path: '/app/forgot-password', last: 'Back to sign in' },
  { name: 'reset-password', path: '/app/reset-password?token=fictional', last: 'Back to sign in' },
];

const shot = async (page: Page, name: string) => {
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  if (process.env.DAYMARK_SHOTS) {
    await page.screenshot({
      path: join(process.env.DAYMARK_SHOTS, `${name}-${String(width)}x${String(height)}.png`),
    });
  }
};

test.use({ reducedMotion: 'reduce' });

test('the password waits behind a link where there is another way in', async ({
  page,
  daymark,
}) => {
  let instance: Partial<typeof INSTANCE> = { providers: ['google'], magicLink: false };
  await page.route('**/api/instance', (route) =>
    route.fulfill({ json: { ...INSTANCE, baseUrl: daymark.url, ...instance } }),
  );
  const password = page.getByLabel('Password', { exact: true });
  const open = page.getByRole('button', { name: 'Use a password instead' });

  await page.goto('/app/');
  await expect(open).toBeVisible();
  await expect(password).toBeHidden();
  await expect(page.getByText('Keep me signed in on this device')).toBeHidden();
  // The link asks for the email first; with it typed, Enter goes straight to the password.
  await open.click();
  await expect(page.getByLabel('Email')).toBeFocused();
  await expect(password).toBeVisible();
  await page.reload();
  await page.getByLabel('Email').fill('ada@example.test');
  await page.getByLabel('Email').press('Enter');
  await expect(password).toBeFocused();

  // Where mail works, the email's own button sends a link instead.
  instance = { providers: [], magicLink: true };
  await page.goto('/app/');
  await expect(page.getByRole('button', { name: 'Email me a sign-in link' })).toBeVisible();
  await expect(password).toBeHidden();

  // Someone whose provider failed, or whose address was just confirmed, finds it open.
  await page.goto('/app/sign-in?confirmed=1');
  await expect(password).toBeVisible();

  // With only passkeys beside it the password stays: not everyone has made one.
  instance = { providers: [], magicLink: false };
  await page.goto('/app/');
  await expect(password).toBeVisible();
  await expect(open).toBeHidden();
});

test('each provider’s button has its logo, and its whole name at every size', async ({
  page,
  daymark,
}) => {
  await page.route('**/api/instance', (route) =>
    route.fulfill({ json: { ...INSTANCE, baseUrl: daymark.url } }),
  );
  // Side by side on a laptop the button shows only the name; a tall window and a phone show it all.
  for (const [width, height, whole] of [
    [1280, 720, false],
    [1440, 1200, true],
    [320, 640, true],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/app/');
    for (const name of ['Google', 'Facebook', 'GitHub']) {
      const button = page.getByRole('button', { name: `Continue with ${name}`, exact: true });
      await expect(button.locator('svg')).toBeVisible();
      const verb = await button.locator('.signin-verb').boundingBox();
      expect((verb?.width ?? 0) > 1).toBe(whole);
      expect(await button.evaluate((b) => b.scrollWidth <= b.clientWidth)).toBe(true);
    }
    await shot(page, 'sign-in-logos');
  }
});

for (const size of LAPTOPS) {
  test.describe(`${String(size.width)}×${String(size.height)}`, () => {
    test.use({ viewport: size });

    for (const screen of SCREENS) {
      test(`${screen.name} fits without scrolling`, async ({ page, daymark }) => {
        await page.route('**/api/instance', (route) =>
          route.fulfill({ json: { ...INSTANCE, baseUrl: daymark.url, ...screen.instance } }),
        );
        if (screen.invite) {
          await page.route('**/api/invites/*', (route) => route.fulfill({ json: screen.invite }));
        }
        await page.route('**/api/password-link', (route) =>
          route.fulfill({ json: { works: true } }),
        );
        await page.goto(screen.path);
        await screen.open?.(page);
        await expect(page.getByText(screen.last).last()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await shot(page, screen.name);
        await expect(page.getByText(screen.last).last()).toBeInViewport({ ratio: 1 });
        await expect(
          page.getByText('Every good day starts as a date on the calendar.'),
        ).toBeInViewport({ ratio: 1 });
        const over = await page.evaluate(() => {
          const { scrollHeight, clientHeight, scrollWidth, clientWidth } = document.documentElement;
          // A button whose words don't fit widens the card past the form's own width.
          const card = document.querySelector('.signin-card');
          return {
            down: scrollHeight - clientHeight,
            across: scrollWidth - clientWidth,
            card: card ? card.scrollWidth - card.clientWidth : 0,
            buttons: [...document.querySelectorAll<HTMLElement>('.signin-ways .btn')].filter(
              (b) => b.scrollWidth > b.clientWidth,
            ).length,
          };
        });
        expect(over).toEqual({ down: 0, across: 0, card: 0, buttons: 0 });
      });
    }

    for (const path of ['/', '/countdown/birthday', '/self-hosting', '/privacy']) {
      test(`${path} opens on a whole first screen`, async ({ page }) => {
        await page.goto(path);
        await page.evaluate(() => document.fonts.ready);
        await shot(page, path === '/' ? 'landing' : path.slice(1).replace('/', '-'));
        await expect(page.locator('h1')).toBeInViewport({ ratio: 1 });
        // The landing page's pictures clear the foot of the window beside the words.
        if (path === '/' && size.width >= 1100) {
          const phone = await page.locator('.screen-phone').boundingBox();
          expect((phone?.y ?? 0) + (phone?.height ?? 0)).toBeLessThanOrEqual(size.height - 16);
        }
      });
    }
  });
}

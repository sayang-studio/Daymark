// M40: the landing page promises only what the instance offers.
import { BASE_FONTS, FONTS } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { landingPage } from './landing';
import { DEFAULT_ASSETS } from './pages';
import { ALL_FEATURES, type SiteFeatures } from './site';

const NONE: SiteFeatures = {
  reminders: false,
  mail: false,
  guestBooks: false,
  guestPhotos: false,
  mcp: false,
  providers: [],
  video: false,
  images: { uploads: false, library: false, urls: false },
  androidApp: null,
};

const page = (features: Partial<SiteFeatures>) =>
  landingPage({
    signUp: 'closed',
    now: Date.UTC(2026, 11, 6),
    assets: DEFAULT_ASSETS,
    baseUrl: new URL('https://daymark.example'),
    indexed: false,
    features: { ...NONE, ...features },
  });

describe('what a deck can do', () => {
  it('names every feature an instance has switched on', () => {
    const html = page(ALL_FEATURES);
    expect(html).toContain('a looping video or Live Photo');
    expect(html).toContain('reminded by a notification or an email');
    expect(html).toContain('A guest book</b> on each moment');
    expect(html).toContain('photographs from the guests themselves');
    expect(html).toContain('sign in with Google');
    expect(html).toContain('MCP endpoint');
    // The Android app, beside both invitations to begin.
    expect(html.match(/Get it on Google Play/g)).toHaveLength(2);
    expect(html).toContain(
      'Upload photographs, pick from the image library or link to a photograph online',
    );
  });

  it('leaves out what an instance has switched off', () => {
    const html = page({});
    for (const missing of [
      'Live Photo',
      'reminded by',
      'guest book',
      'guests themselves',
      'sign in with',
      'MCP',
      'Upload photographs',
      'ick from the image library',
      'pload your own',
      'Google Play',
    ]) {
      expect(html).not.toContain(missing);
    }
  });

  it('words each choice from what is there', () => {
    const line = (images: Partial<SiteFeatures['images']>) =>
      /give it a picture[^]*?<p>([^<]*)<\/p>/.exec(
        page({ images: { ...NONE.images, ...images } }),
      )?.[1];
    const kinds = 'travel, holidays, milestones, places and more.';
    expect(line({ uploads: true, library: true, urls: true })).toBe(
      `Upload your own photographs, link to one online or pick from the image library: ${kinds}`,
    );
    expect(line({ urls: true })).toBe(`Link to a photograph online: ${kinds}`);
    expect(line({})).toBe(`Travel, holidays, milestones, places and more.`);
    expect(page({ reminders: true })).toContain('reminded by a notification</li>');
    expect(page({ providers: ['github', 'facebook'] })).toContain(
      'sign in with GitHub or Facebook',
    );
    expect(page({ images: { uploads: false, library: true, urls: false } })).toContain(
      '<li>Pick from the image library</li>',
    );
    expect(page({ guestBooks: true })).not.toContain('guests themselves');
  });

  it('sizes every screenshot and loads it lazily', () => {
    // The footer's mascot is decoration, not a screenshot.
    const imgs = [...page(ALL_FEATURES).matchAll(/<img [^>]*>/g)]
      .map(([img]) => img)
      .filter((img) => !img.includes('sayang') && !img.includes('/icon.svg'));
    expect(imgs).toHaveLength(6);
    for (const img of imgs) {
      expect(img).toMatch(/width="\d+" height="\d+" alt="[^"]+" loading="lazy" decoding="async"/);
    }
  });
});

describe('the 30-second tour', () => {
  it('waits for a click, says what it shows, and is described for search engines', () => {
    const html = page({});
    expect(html).toContain('<video controls preload="none" playsinline');
    expect(html).toContain('src="/assets/landing/video/intro.mp4"');
    expect(html).toContain('poster="/assets/landing/video/intro-poster.webp"');
    expect(html).toContain('aria-describedby="tour-text"');
    expect(html).not.toContain('autoplay');
    expect(html).toContain('"@type":"VideoObject"');
    expect(html).toContain('https://daymark.example/assets/landing/video/intro.mp4');
  });
});

describe('the fonts a page loads early', () => {
  it('are ones the build makes a face of in fonts.css', () => {
    const files = [
      ...page(ALL_FEATURES).matchAll(/rel="preload" href="[^"]*\/([^"/]+)\.woff2"/g),
    ].map((m) => m[1]);
    expect(files.length).toBeGreaterThan(4);
    const made = BASE_FONTS.flatMap((id) =>
      FONTS[id].faces.map(([weight, style]) => `${id}-latin-${String(weight)}-${style}`),
    );
    for (const file of files) expect(made).toContain(file);
  });
});

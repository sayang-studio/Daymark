// Tests for the domain schemas.
import { describe, expect, it } from 'vitest';

import { sampleDeck, sampleEvent } from './fixtures';
import {
  DeckSchema,
  EventSchema,
  ImageSchema,
  InstanceSettingsSchema,
  DEFAULT_SETTINGS,
  SlugSchema,
  StorageKeySchema,
} from './schema';

describe('DeckSchema', () => {
  it('accepts the sample deck as it is', () => {
    expect(DeckSchema.parse(sampleDeck())).toEqual(sampleDeck());
  });

  it('trims text and requires a name', () => {
    expect(DeckSchema.parse(sampleDeck({ name: '  Winter  ' })).name).toBe('Winter');
    expect(DeckSchema.safeParse(sampleDeck({ name: '   ' })).success).toBe(false);
  });

  it('rejects an id used twice, across events and images', () => {
    const twice = sampleDeck({ events: [sampleEvent(), sampleEvent()] });
    expect(DeckSchema.safeParse(twice).success).toBe(false);
    const clash = sampleDeck({
      events: [
        sampleEvent({ images: [{ id: 'ev-newyear', source: { kind: 'upload', key: 'a.jpg' } }] }),
      ],
    });
    expect(DeckSchema.safeParse(clash).success).toBe(false);
  });

  it('allows a deck without events or a short link', () => {
    expect(DeckSchema.safeParse(sampleDeck({ events: [], slug: null })).success).toBe(true);
  });
});

describe('EventSchema', () => {
  it('needs a real local time and a known zone', () => {
    expect(EventSchema.safeParse(sampleEvent({ localDateTime: '2027-02-30T10:00' })).success).toBe(
      false,
    );
    expect(EventSchema.safeParse(sampleEvent({ localDateTime: '2027-01-01T00:00Z' })).success).toBe(
      false,
    );
    expect(EventSchema.safeParse(sampleEvent({ timeZone: 'Mars/Olympus' })).success).toBe(false);
    expect(EventSchema.safeParse(sampleEvent({ timeZone: 'Asia/Kuala_Lumpur' })).success).toBe(
      true,
    );
  });

  it('needs a headline and names both ends of a route', () => {
    expect(EventSchema.safeParse(sampleEvent({ headline: '' })).success).toBe(false);
    expect(EventSchema.safeParse(sampleEvent({ route: { from: 'AAL', to: ' ' } })).success).toBe(
      false,
    );
  });
});

describe('ImageSchema', () => {
  it('takes only https addresses', () => {
    const url = (u: string) => ({ id: 'i', source: { kind: 'url', url: u } });
    expect(ImageSchema.safeParse(url('https://example.com/a.jpg')).success).toBe(true);
    expect(ImageSchema.safeParse(url('http://example.com/a.jpg')).success).toBe(false);
    expect(ImageSchema.safeParse(url('javascript:alert(1)')).success).toBe(false);
  });

  it('keeps the focus point inside the image', () => {
    const at = (x: number) => ({
      id: 'i',
      source: { kind: 'upload', key: 'a.jpg' },
      focus: { x, y: 0.5 },
    });
    expect(ImageSchema.safeParse(at(1)).success).toBe(true);
    expect(ImageSchema.safeParse(at(1.2)).success).toBe(false);
  });
});

describe('StorageKeySchema', () => {
  it('refuses keys that could leave their folder', () => {
    for (const key of ['u/1/a.jpg', 'library/dusk.jpg']) {
      expect(StorageKeySchema.safeParse(key).success).toBe(true);
    }
    for (const key of ['/etc/passwd', 'u/../x', '..', 'u//a', 'u/./a', 'u/', '']) {
      expect(StorageKeySchema.safeParse(key).success).toBe(false);
    }
  });
});

describe('SlugSchema', () => {
  it('takes short readable names only', () => {
    for (const slug of ['winter', 'mia-30', 'a'])
      expect(SlugSchema.safeParse(slug).success).toBe(true);
    const id = '0b7c2c3e-1f2a-4d5e-8f90-a1b2c3d4e5f6';
    for (const slug of ['Winter', '-a', 'a-', 'a--b', 'a b', 'x'.repeat(49), id]) {
      expect(SlugSchema.safeParse(slug).success).toBe(false);
    }
  });
});

describe('InstanceSettingsSchema', () => {
  it('accepts the defaults', () => {
    expect(InstanceSettingsSchema.parse(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS);
  });
});

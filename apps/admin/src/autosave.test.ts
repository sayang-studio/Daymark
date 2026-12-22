import type { DeckEvent, EventPatch } from '@daymark/core';
import { describe, expect, it } from 'vitest';

import { savedUnheard } from './autosave';

const moment = (patch: Partial<DeckEvent> = {}): DeckEvent => ({
  id: 'm1',
  localDateTime: '2027-05-14T18:00',
  timeZone: 'Europe/Copenhagen',
  headline: 'Harbour day',
  visible: true,
  images: [],
  version: 4,
  ...patch,
});

const sent = (patch: EventPatch, version = 3) => [{ version, patch }];

describe('savedUnheard', () => {
  it('knows the save whose answer was lost', () => {
    expect(savedUnheard(moment(), sent({ headline: 'Harbour day' }))).toBe(true);
  });

  it('takes a cleared field as sent when the server has none', () => {
    expect(savedUnheard(moment(), sent({ eyebrow: null }))).toBe(true);
    expect(savedUnheard(moment({ eyebrow: 'Summer' }), sent({ eyebrow: null }))).toBe(false);
  });

  it('compares photographs and an album without the ids the server gave them', () => {
    const source = { kind: 'url' as const, url: 'https://example.com/a.jpg' };
    const saved = moment({
      images: [{ id: 'i1', source, alt: 'A pier' }],
      memory: { note: 'Warm', images: [{ id: 'i2', source }] },
    });
    const patch: EventPatch = {
      images: [{ alt: 'A pier', source }],
      memory: { images: [{ source }], note: 'Warm' },
    };
    expect(savedUnheard(saved, sent(patch))).toBe(true);
    expect(savedUnheard(saved, sent({ ...patch, images: [] }))).toBe(false);
    expect(savedUnheard(saved, sent({ memory: { images: [{ source }] } }))).toBe(false);
  });

  it('leaves someone else’s change to the person', () => {
    expect(savedUnheard(moment({ headline: 'Beach day' }), sent({ headline: 'Harbour day' }))).toBe(
      false,
    );
    // Mine landed, then someone saved on top of it: their other fields are news.
    expect(savedUnheard(moment({ version: 5 }), sent({ headline: 'Harbour day' }))).toBe(false);
    expect(savedUnheard(moment(), [])).toBe(false);
  });

  it('finds the save that landed among several without an answer', () => {
    const lost = [
      ...sent({ headline: 'Harbour day' }),
      ...sent({ headline: 'Harbour day', eyebrow: 'Summer' }),
    ];
    expect(savedUnheard(moment(), lost)).toBe(true);
  });
});

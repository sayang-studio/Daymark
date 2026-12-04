import { describe, expect, it } from 'vitest';

import { EXPORT_FORMAT, EXPORT_VERSION, exportDeck, parseDeckExport } from './export';
import { sampleDeck } from './fixtures';

const at = '2026-12-04T12:00:00.000Z';
const fileFor = (image: { id: string }) => `images/${image.id}.jpg`;

describe('exportDeck', () => {
  it('writes a versioned document without ids, keeping URLs and naming files', () => {
    const doc = exportDeck(sampleDeck(), fileFor, at);
    expect(doc).toMatchObject({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: at });
    expect(JSON.stringify(doc)).not.toMatch(/"id"/);
    const lisbon = doc.deck.events[0];
    expect(lisbon?.images.map((i) => i.source)).toEqual([
      { kind: 'url', url: 'https://images.example.com/sea.jpg' },
      { kind: 'file', file: 'images/img-dusk.jpg' },
    ]);
    expect(lisbon?.images[1]?.alt).toBe('Dusk');
    expect(lisbon?.route).toEqual({ from: 'AAL', via: 'AMS', to: 'LIS' });
  });

  it('refuses a file name that would leave images/', () => {
    expect(() => exportDeck(sampleDeck(), () => 'images/../secret', at)).toThrow();
    expect(() => exportDeck(sampleDeck(), () => '../x.jpg', at)).toThrow();
  });
});

describe('parseDeckExport', () => {
  it('reads back what exportDeck wrote, also through JSON', () => {
    const doc = exportDeck(sampleDeck(), fileFor, at);
    expect(parseDeckExport(JSON.parse(JSON.stringify(doc)))).toEqual({ ok: true, value: doc });
  });

  it('says plainly when the file is something else', () => {
    expect(parseDeckExport({ hello: 'world' })).toEqual({
      ok: false,
      error: 'This is not a Daymark deck export.',
    });
    expect(parseDeckExport(null).ok).toBe(false);
  });

  it('asks for an update for a newer version', () => {
    const doc = { ...exportDeck(sampleDeck(), fileFor, at), version: EXPORT_VERSION + 1 };
    expect(parseDeckExport(doc)).toEqual({
      ok: false,
      error: 'This deck was exported by a newer Daymark. Update to import it.',
    });
  });

  it('points at what is damaged', () => {
    const doc = exportDeck(sampleDeck(), fileFor, at);
    const broken = JSON.parse(JSON.stringify(doc)) as { deck: { events: { timeZone: string }[] } };
    const second = broken.deck.events[1];
    if (second) second.timeZone = 'Nowhere/Land';
    const result = parseDeckExport(broken);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('deck.events.1.timeZone');
  });
});

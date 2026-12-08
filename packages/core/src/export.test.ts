// Tests for exporting decks and reading every export version.
import { describe, expect, it } from 'vitest';

import { EXPORT_FORMAT, EXPORT_VERSION, exportDeck, parseDeckExport } from './export';
import { sampleDeck, sampleEvent } from './fixtures';
import { MAX_DECK_IMAGES } from './schema';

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

  it('keeps a moment’s countdown layout', () => {
    const deck = sampleDeck();
    const first = deck.events[0];
    if (first) first.theme = { ...first.theme, countdown: 'days' };
    deck.theme = { countdown: 'quiet' };
    const doc = parseDeckExport(JSON.parse(JSON.stringify(exportDeck(deck, fileFor, at))));
    expect(doc.ok && doc.value.deck.theme.countdown).toBe('quiet');
    expect(doc.ok && doc.value.deck.events[0]?.theme?.countdown).toBe('days');
  });

  it('keeps a moment’s repeat rule', () => {
    const deck = sampleDeck();
    const first = deck.events[0];
    if (first) first.repeat = { every: 'year', startYear: 1996 };
    const doc = parseDeckExport(JSON.parse(JSON.stringify(exportDeck(deck, fileFor, at))));
    expect(doc.ok && doc.value.deck.events.map((e) => e.repeat)).toEqual([
      { every: 'year', startYear: 1996 },
      undefined,
      undefined,
    ]);
  });

  it('refuses a repeat rule it does not know', () => {
    const doc = JSON.parse(JSON.stringify(exportDeck(sampleDeck(), fileFor, at))) as {
      deck: { events: Record<string, unknown>[] };
    };
    const first = doc.deck.events[0];
    if (first) first.repeat = { every: 'fortnight' };
    expect(parseDeckExport(doc).ok).toBe(false);
  });

  it('round-trips a theme preset and its tokens', () => {
    const deck = sampleDeck();
    deck.theme = { preset: 'winter', countdown: 'days' };
    const first = deck.events[0];
    if (first) first.theme = { preset: 'party', transition: 'quick', display: 'fraunces' };
    const doc = parseDeckExport(JSON.parse(JSON.stringify(exportDeck(deck, fileFor, at))));
    expect(doc.ok && doc.value.deck.theme).toEqual({ preset: 'winter', countdown: 'days' });
    expect(doc.ok && doc.value.deck.events[0]?.theme).toEqual({
      preset: 'party',
      transition: 'quick',
      display: 'fraunces',
    });
  });

  it('refuses a theme or font it does not know', () => {
    for (const theme of [{ preset: 'disco' }, { display: 'comic-sans' }]) {
      const doc = JSON.parse(JSON.stringify(exportDeck(sampleDeck(), fileFor, at))) as {
        deck: { theme: Record<string, unknown> };
      };
      doc.deck.theme = theme;
      expect(parseDeckExport(doc).ok).toBe(false);
    }
  });

  it('still reads a version 3 file, as the current version in the default theme', () => {
    const { deck, ...head } = exportDeck(sampleDeck(), fileFor, at);
    const v3 = { ...head, version: 3, deck };
    const result = parseDeckExport(JSON.parse(JSON.stringify(v3)));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.version).toBe(EXPORT_VERSION);
      expect(result.value.deck.theme.preset).toBeUndefined();
    }
  });

  it('still reads a version 2 file, as the current version with moments that happen once', () => {
    const { deck, ...head } = exportDeck(sampleDeck(), fileFor, at);
    const v2 = { ...head, version: 2, deck };
    const result = parseDeckExport(JSON.parse(JSON.stringify(v2)));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.version).toBe(EXPORT_VERSION);
      expect(result.value.deck.events).toHaveLength(3);
      expect(result.value.deck.events.every((e) => e.repeat === undefined)).toBe(true);
    }
  });

  it('still reads a version 1 file, as the current version without layouts', () => {
    const v1 = { ...exportDeck(sampleDeck(), fileFor, at), version: 1 };
    const result = parseDeckExport(JSON.parse(JSON.stringify(v1)));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.version).toBe(EXPORT_VERSION);
      expect(result.value.deck.name).toBe(sampleDeck().name);
      expect(result.value.deck.events.every((e) => e.theme?.countdown === undefined)).toBe(true);
    }
  });

  it('still reads a version 4 file, without memories or credits', () => {
    const { deck, ...head } = exportDeck(sampleDeck(), fileFor, at);
    const v4 = { ...head, version: 4, deck };
    const result = parseDeckExport(JSON.parse(JSON.stringify(v4)));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.version).toBe(EXPORT_VERSION);
      expect(result.value.deck.afterDay).toBeUndefined();
      expect(result.value.deck.events.every((e) => e.memory === undefined)).toBe(true);
    }
  });

  it('round-trips memories, the after-the-day choice and credits (version 5)', () => {
    const credit = {
      provider: 'unsplash' as const,
      name: 'Ana Lund',
      url: 'https://unsplash.com/@ana',
    };
    const deck = sampleDeck({
      afterDay: 'memories',
      archived: { at: '2026-12-01T10:00:00.000Z', link: false },
      events: [
        sampleEvent({
          localDateTime: '2026-10-25T08:00',
          images: [
            {
              id: 'img-a',
              source: { kind: 'url', url: 'https://images.example.com/a.jpg' },
              credit,
            },
          ],
          memory: {
            note: 'That rooftop',
            images: [
              { id: 'img-b', source: { kind: 'upload', key: 'u/1/b.jpg' }, alt: 'Tram' },
              { id: 'img-c', source: { kind: 'url', url: 'https://images.example.com/c.jpg' } },
            ],
          },
        }),
      ],
    });
    const doc = exportDeck(deck, fileFor, at);
    expect(doc.version).toBe(EXPORT_VERSION);
    expect(doc.deck).not.toHaveProperty('archived');
    const result = parseDeckExport(JSON.parse(JSON.stringify(doc)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [event] = result.value.deck.events;
    expect(result.value.deck.afterDay).toBe('memories');
    expect(event?.images[0]?.credit).toEqual(credit);
    expect(event?.memory?.note).toBe('That rooftop');
    expect(event?.memory?.images.map((i) => i.source)).toEqual([
      { kind: 'file', file: fileFor({ id: 'img-b' }) },
      { kind: 'url', url: 'https://images.example.com/c.jpg' },
    ]);
  });

  it('still reads a version 5 file, its photographs still', () => {
    const { deck, ...head } = exportDeck(sampleDeck(), fileFor, at);
    const v5 = {
      ...head,
      version: 5,
      deck: {
        ...deck,
        afterDay: 'memories',
        events: deck.events.map((e) => ({ ...e, memory: { note: 'After', images: [] } })),
      },
    };
    const result = parseDeckExport(JSON.parse(JSON.stringify(v5)));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.version).toBe(EXPORT_VERSION);
      expect(result.value.deck.afterDay).toBe('memories');
      const images = result.value.deck.events.flatMap((e) => e.images);
      expect(images.length).toBeGreaterThan(0);
      expect(images.every((i) => i.video === undefined)).toBe(true);
    }
  });

  it('round-trips the pace on a TV (version 6); an older file leaves it to the default', () => {
    const doc = exportDeck(sampleDeck({ kioskSeconds: 15 }), fileFor, at);
    expect(doc.deck.kioskSeconds).toBe(15);
    const back = parseDeckExport(JSON.parse(JSON.stringify(doc)));
    expect(back.ok && back.value.deck.kioskSeconds).toBe(15);
    const { kioskSeconds, ...deck } = doc.deck;
    void kioskSeconds;
    const v5 = parseDeckExport(JSON.parse(JSON.stringify({ ...doc, version: 5, deck })));
    expect(v5.ok).toBe(true);
    if (v5.ok) expect(v5.value.deck.kioskSeconds).toBeUndefined();
    expect(parseDeckExport({ ...doc, deck: { ...doc.deck, kioskSeconds: 2 } }).ok).toBe(false);
  });

  it('round-trips a video with its files and leaves out one whose files are gone (version 6)', () => {
    const video = { kind: 'loop' as const, seconds: 12, sizes: [960], formats: ['mp4'] } as const;
    const deck = sampleDeck({
      events: [
        sampleEvent({
          images: [
            {
              id: 'v1',
              source: { kind: 'upload', key: 'uploads/u/v1' },
              video: { ...video, sizes: [960], formats: ['mp4'] },
            },
            {
              id: 'v2',
              source: { kind: 'upload', key: 'uploads/u/v2' },
              video: { ...video, kind: 'live', sizes: [960], formats: ['mp4'] },
            },
          ],
        }),
      ],
    });
    const doc = exportDeck(deck, fileFor, at, (image) =>
      image.id === 'v1' ? [{ size: 960, format: 'mp4', file: 'images/v1-960.mp4' }] : [],
    );
    const result = parseDeckExport(JSON.parse(JSON.stringify(doc)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [first, second] = result.value.deck.events[0]?.images ?? [];
    expect(first?.video).toEqual({
      kind: 'loop',
      seconds: 12,
      files: [{ size: 960, format: 'mp4', file: 'images/v1-960.mp4' }],
    });
    expect(second?.video).toBeUndefined();
  });

  it('round-trips a moment’s programme (version 7); a version 6 file reads without one', () => {
    const programme = {
      from: '10:00',
      items: [
        { id: 'p1', time: '14:00', title: 'Ceremony', place: 'Linden Chapel', remind: true },
        { id: 'p2', time: '17:30', title: 'Dinner under the lindens' },
      ],
    };
    const doc = exportDeck(sampleDeck({ events: [sampleEvent({ programme })] }), fileFor, at);
    expect(doc.version).toBe(EXPORT_VERSION);
    expect(doc.deck.events[0]?.programme).toEqual(programme);
    const back = parseDeckExport(JSON.parse(JSON.stringify(doc)));
    expect(back.ok && back.value.deck.events[0]?.programme).toEqual(programme);

    const v6 = parseDeckExport(JSON.parse(JSON.stringify({ ...doc, version: 6 })));
    expect(v6.ok).toBe(true);
    if (v6.ok) {
      expect(v6.value.version).toBe(EXPORT_VERSION);
      expect(v6.value.deck.events[0]?.programme).toBeUndefined();
    }
    const bad = { ...programme, items: [{ id: 'x', time: '25:00', title: 'Late' }] };
    const broken = {
      ...doc,
      deck: { ...doc.deck, events: [{ ...doc.deck.events[0], programme: bad }] },
    };
    expect(parseDeckExport(JSON.parse(JSON.stringify(broken))).ok).toBe(false);
  });

  it('round-trips the deck’s own photographs (version 8); a version 7 file reads without them', () => {
    const images = [
      {
        id: 'd1',
        source: { kind: 'upload' as const, key: 'uploads/ana/fjord.webp' },
        alt: 'Fjord',
      },
      { id: 'd2', source: { kind: 'url' as const, url: 'https://example.com/dusk.jpg' } },
    ];
    const doc = exportDeck(sampleDeck({ images }), fileFor, at);
    expect(doc.version).toBe(8);
    expect(doc.deck.images).toEqual([
      { source: { kind: 'file', file: 'images/d1.jpg' }, alt: 'Fjord' },
      { source: { kind: 'url', url: 'https://example.com/dusk.jpg' } },
    ]);
    const back = parseDeckExport(JSON.parse(JSON.stringify(doc)));
    expect(back.ok && back.value.deck.images).toEqual(doc.deck.images);
    // A deck without any writes none.
    expect(exportDeck(sampleDeck(), fileFor, at).deck.images).toBeUndefined();

    const { images: _dropped, ...deck } = doc.deck;
    void _dropped;
    const v7 = parseDeckExport(JSON.parse(JSON.stringify({ ...doc, version: 7, deck })));
    expect(v7.ok).toBe(true);
    if (v7.ok) {
      expect(v7.value.version).toBe(EXPORT_VERSION);
      expect(v7.value.deck.images).toBeUndefined();
    }
    const tooMany = {
      ...doc,
      deck: { ...doc.deck, images: Array(MAX_DECK_IMAGES + 1).fill(doc.deck.images?.[1]) },
    };
    expect(parseDeckExport(JSON.parse(JSON.stringify(tooMany))).ok).toBe(false);
  });

  it('refuses a video file outside images/ or of a size it does not know', () => {
    const doc = JSON.parse(JSON.stringify(exportDeck(sampleDeck(), fileFor, at))) as {
      deck: { events: { images: Record<string, unknown>[] }[] };
    };
    const image = doc.deck.events[0]?.images[0];
    if (!image) throw new Error('The sample deck has a photograph');
    image.video = { kind: 'loop', seconds: 5, files: [{ size: 960, format: 'mp4', file: '../x' }] };
    expect(parseDeckExport(doc).ok).toBe(false);
    image.video = {
      kind: 'loop',
      seconds: 5,
      files: [{ size: 720, format: 'mp4', file: 'images/a.mp4' }],
    };
    expect(parseDeckExport(doc).ok).toBe(false);
  });

  it('refuses an album larger than a memory holds', () => {
    const doc = JSON.parse(JSON.stringify(exportDeck(sampleDeck(), fileFor, at))) as {
      deck: { events: { memory?: unknown }[] };
    };
    const image = { source: { kind: 'url', url: 'https://images.example.com/x.jpg' } };
    const first = doc.deck.events[0];
    if (first) first.memory = { images: Array.from({ length: 41 }, () => image) };
    expect(parseDeckExport(doc).ok).toBe(false);
  });

  it('refuses a layout it does not know', () => {
    const doc = JSON.parse(JSON.stringify(exportDeck(sampleDeck(), fileFor, at))) as {
      deck: { theme: Record<string, unknown> };
    };
    doc.deck.theme.countdown = 'sundial';
    expect(parseDeckExport(doc).ok).toBe(false);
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

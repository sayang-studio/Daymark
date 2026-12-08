// Tests for decks' web app manifests.
import { describe, expect, it } from 'vitest';

import { deckIcons, deckManifest, iconSource, iconVersion } from './install';

describe('deck manifests', () => {
  it('shortens a long name for the Home Screen and keeps the full one', () => {
    const manifest = deckManifest({
      deckPath: '/d/x',
      name: 'Our very long trip around the islands',
      description: 'd',
      color: '#2e1f24',
      icons: null,
    });
    expect(manifest.name).toBe('Our very long trip around the islands');
    expect(manifest.short_name).toBe('Our very long trip arou…');
  });

  it('cuts the icon from the first stored photograph, skipping external ones', async () => {
    const image = (source: object, x = 0.5) => ({ source, focus: { x, y: 0.5 }, alt: '' });
    const deck = {
      name: 'n',
      description: '',
      opening: 0,
      events: [
        { images: [image({ kind: 'url', url: 'https://example.com/a.jpg' })] },
        { images: [image({ kind: 'library', key: 'library/b' }, 0.2)] },
      ],
    } as unknown as Parameters<typeof iconSource>[0];
    const source = iconSource(deck);
    expect(source).toEqual({ key: 'library/b', focus: { x: 0.2, y: 0.5 } });
    if (!source) return;
    // A new focus point is a new address, so Home Screens fetch the new icon.
    expect(await iconVersion(source)).not.toBe(
      await iconVersion({ ...source, focus: { x: 0.3, y: 0.5 } }),
    );
    const icons = await deckIcons('/d/x', source);
    expect(icons?.path(180)).toMatch(/^\/d\/x\/apple-touch-icon\.png\?v=[0-9a-f]{12}$/);
    expect(icons?.path(512)).toMatch(/^\/d\/x\/icon-512\.png\?v=/);
  });
});

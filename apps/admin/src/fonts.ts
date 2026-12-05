// The presentation's fonts beyond the default two (linked in index.html), added to the page the
// first time a preview or the theme picker needs them.
import { BASE_FONTS, type FontId } from '@daymark/core';

const loaded = new Set<FontId>(BASE_FONTS);

export function loadFonts(fonts: Iterable<FontId>): void {
  for (const id of fonts) {
    if (loaded.has(id)) continue;
    loaded.add(id);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `/fonts/${id}.css`;
    document.head.append(link);
  }
}

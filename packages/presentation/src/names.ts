// Names the server and the offline worker share (M19); no browser types, so the server can
// import them.

export const SW_PATH = '/deck-sw.js';
export const SW_SCOPE = '/d/';
/** Set by the server on a deck page the worker may keep. */
export const KEEP_HEADER = 'X-Daymark-Offline';
/** Its value on a 404 for a moment the deck doesn't have: forget that page, keep the deck's. */
export const MOMENT_GONE = 'no-moment';
/** The id of the deck a kept page is of, as its address may be the deck's id or its short link. */
export const DECK_HEADER = 'X-Daymark-Deck';
/** Set by the worker when it asks for a page only to keep it, so it isn't counted as a view. */
export const SAVE_HEADER = 'X-Daymark-Save';

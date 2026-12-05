// Names the server and the offline worker share (M19); no browser types, so the server can
// import them.

export const SW_PATH = '/deck-sw.js';
export const SW_SCOPE = '/d/';
/** Set by the server on a deck page the worker may keep. */
export const KEEP_HEADER = 'X-Daymark-Offline';
/** Set by the worker when it asks for a page only to keep it, so it isn't counted as a view. */
export const SAVE_HEADER = 'X-Daymark-Save';

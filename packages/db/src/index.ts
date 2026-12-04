export type { Db, OpenOptions } from './client';
export { openDatabase, ping } from './client';
export {
  ConflictError,
  type DeckImport,
  type DeckUpdate,
  type EventValues,
  MAX_EVENTS,
  createDeck,
  createEvent,
  deleteDeck,
  deleteEvent,
  duplicateDeck,
  duplicateEvent,
  findDeckByRef,
  getDeck,
  importDeck,
  listDecks,
  reorderDecks,
  reorderEvents,
  updateDeck,
  updateEvent,
} from './decks';
export type { User } from './users';
export {
  countAdmins,
  countUsers,
  createUser,
  getSettings,
  getUser,
  soleUserEmail,
  updateSettings,
} from './users';
export { authSchema } from './schema';
export {
  addLibraryImage,
  deleteLibraryImage,
  getLibraryImage,
  libraryHasKey,
  listLibrary,
  updateLibraryImage,
} from './library';

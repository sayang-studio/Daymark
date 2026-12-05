// Runs anywhere: Node opens the database through `@daymark/db/sqlite`, Workers through
// `@daymark/db/durable`, so neither bundle pulls in the other's driver.
export type { Db } from './db';
export { ping } from './db';
export {
  ConflictError,
  type DeckImport,
  type DeckUpdate,
  type EventValues,
  MAX_EVENTS,
  StaleError,
  createDeck,
  createEvent,
  deleteDeck,
  deckById,
  discoverableDecks,
  setGalleryHidden,
  uploadsInUse,
  deleteEvent,
  duplicateDeck,
  duplicateEvent,
  findDeckByRef,
  getDeck,
  importDeck,
  listDecks,
  makeYearInReview,
  reorderDecks,
  reorderEvents,
  updateDeck,
  updateEvent,
} from './decks';
export type { User, UserSummary } from './users';
export {
  countAdmins,
  countUsers,
  createUser,
  emailTaken,
  getSettings,
  getUserSummary,
  listUsers,
  markSignedIn,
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
export {
  type Invite,
  claimInvite,
  createInvite,
  findOpenInvite,
  finishInvite,
  listOpenInvites,
  releaseInvite,
  withdrawInvite,
} from './invites';
export { deckViewDays, recordView, viewTotals } from './views';
export { createToken, listTokens, revokeToken, authenticateToken } from './tokens';
export {
  type DueWebhook,
  deleteWebhook,
  getWebhook,
  listWebhooks,
  markWebhookChecked,
  recordWebhookCall,
  rotateWebhookSecret,
  setWebhook,
} from './webhooks';
export {
  type DeckInviteInfo,
  MemberError,
  addMemberByEmail,
  addOrRaise,
  createDeckInvite,
  deckRole,
  findDeckInvite,
  handOverDecks,
  joinDeck,
  listDeckInvites,
  listMembers,
  memberIds,
  removeMember,
  roleAllows,
  setMemberRole,
  withdrawDeckInvite,
} from './members';

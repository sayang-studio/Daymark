// Every call to the server goes through here: JSON in and out, errors as ApiError.
import type {
  DeckCreate,
  DeckEvent,
  DeckGuestBook,
  GuestPhotoPage,
  GuestPost,
  DeckInvitation,
  DeckMember,
  DeckRole,
  DeckPatch,
  EventCreate,
  EventPatch,
  ImportPreview,
  ImportRead,
  ImportSave,
  InstanceSettings,
  CollectionCreate,
  CollectionPatch,
  LibraryCollection,
  LibraryImage,
  LibraryPatch,
  MemberDeck,
  MemberReminders,
  DeckReminders,
  ReminderOffset,
  ApiToken,
  HeldDeck,
  QuotaStatus,
  UnlockStatus,
  Quotas,
  ReportAction,
  ReportCreate,
  ReportGroup,
  Usage,
  PhotoProvider,
  PhotoResult,
  SettingsPatch,
  TokenCreate,
  Webhook,
  UploadedImage,
  UserRole,
} from '@daymark/core';

import { uploadable } from './heic';

export type Me = {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  /** This Daymark asks for a second step and this session hasn't one yet (M31). */
  secondStepNeeded?: boolean;
};
/** What someone signs in with besides a password (M31). */
export type SecondStep = { app: boolean; passkeys: number };
export type Passkey = {
  id: string;
  name: string | null;
  createdAt: string | null;
  backedUp: boolean;
};
/** A Google, Facebook or GitHub account connected to yours (M35). */
export type LinkedProvider = { id: string; providerId: Provider; linkedAt: string | null };
export type SignInMethods = {
  /** Whether this account has a password; one made with a provider or a link has none. */
  password: boolean;
  providers: LinkedProvider[];
  emailConfirmed: boolean;
  app: boolean;
  recoveryCodesLeft: number | null;
  passkeys: Passkey[];
};
/** What signing in with a password answered: done, or a code is needed first (M31). */
export type SignInResult = { twoFactorRedirect?: boolean };
/** The sign-in providers a server can have keys for (M35). */
export type Provider = 'google' | 'facebook' | 'github';
export const PROVIDER_NAMES: Record<Provider, string> = {
  google: 'Google',
  facebook: 'Facebook',
  github: 'GitHub',
};
export type Instance = {
  mode: 'multi-user' | 'single-owner';
  /** Who may make an account; `closed` also whenever mail isn't set up (M35). */
  signUp: 'setup' | 'open' | 'approval' | 'closed';
  /** The public origin (`DAYMARK_BASE_URL`) that links and QR codes use. */
  baseUrl: string;
  /** Whether mail is configured, so people may ask for a password link themselves. */
  mail: boolean;
  /** Sign-in providers with keys (M35), and whether sign-in links by mail work. */
  providers: Provider[];
  magicLink: boolean;
  /** Whether only some email domains may join. */
  signUpDomains: boolean;
  /** The photo providers the server has keys for (M29); empty when photo search is off. */
  photos: PhotoProvider[];
  /** Whether this server can prepare video backgrounds (M27): ffmpeg, or Cloudflare's binding. */
  video: boolean;
  /** Whether an admin switched on the MCP endpoint for AI assistants (M41). */
  mcp: boolean;
  /** Whether owners may open a guest book on their decks (M32). */
  guestBooks: boolean;
  /** Whether owners may take photos from guests on their decks (M33). */
  guestPhotos: boolean;
  /** Whether this server vouches for the Android app, so signing in may end on its address (M49). */
  appLinks: boolean;
};
/** One person on the admins' users list. Dates arrive as ISO strings. */
export type Person = Me & {
  disabled: boolean;
  /** Joining (M35): the address is confirmed, still to confirm, or waits for an admin. */
  emailConfirmed: boolean;
  mustConfirmEmail: boolean;
  awaitingApproval: boolean;
  password: boolean;
  providers: Provider[];
  secondStep: SecondStep;
  decks: number;
  /** The one-time unlock (M52). */
  unlocked: 'paid' | 'granted' | 'kept' | null;
  lastSignInAt: string | null;
  createdAt: string;
};
export type Invitation = {
  id: string;
  email: string | null;
  role: UserRole;
  createdAt: string;
  expiresAt: string;
};
/** Visits to a deck on a UTC day (`YYYY-MM-DD`). */
export type ViewDay = { day: string; views: number };
/** Everything the admin's update notice knows. */
export type UpdateStatus = {
  enabled: boolean;
  current: string | null;
  latest: string | null;
  newer: boolean;
  checkedAt: string | null;
  url: string | null;
  error?: string;
};
/** One backup's outcome (M54). */
export type BackupRecord = {
  at: number;
  ok: boolean;
  error?: string;
  databaseBytes?: number;
  photographs?: number;
  copied?: number;
  restored?: number;
  pending?: number;
};
/** The admins' view of this Daymark's backups. */
export type BackupStatus = {
  kind: 'cloudflare' | 'node' | 'none';
  last: BackupRecord | null;
  lastGood: number | null;
  keepDays: number | null;
  restoreDays: number | null;
  running: boolean;
  lastRestore: { madeAt: number; to: number } | null;
};
export type Session = { id: string; token: string; userAgent?: string | null; createdAt: string };
export type Issue = { path: string; message: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly issues: Issue[] = [],
    /** The whole answer, for errors that carry more (a stale save's newer moment, M23). */
    readonly body: unknown = null,
  ) {
    super(message);
  }
}

type ErrorBody = { error?: string; message?: string; code?: string; issues?: Issue[] };

/** Turns a failed response's body into a sentence a person can act on. */
export function errorFrom(status: number, body: unknown): ApiError {
  const b = (typeof body === 'object' && body !== null ? body : {}) as ErrorBody;
  const fallback =
    status === 401
      ? 'Sign in first.'
      : status === 404
        ? 'That isn’t here any more.'
        : status === 429
          ? 'Too many tries. Wait a minute and try again.'
          : 'Something went wrong. Try again.';
  return new ApiError(status, b.error ?? b.message ?? fallback, b.code, b.issues ?? [], body);
}

export async function request<T>(
  method: string,
  path: string,
  json?: unknown,
  form?: FormData,
): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: json === undefined ? {} : { 'content-type': 'application/json' },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    ...(form ? { body: form } : {}),
  });
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!res.ok) throw errorFrom(res.status, body);
  return body as T;
}

export const api = {
  instance: () => request<Instance>('GET', '/api/instance'),
  me: () => request<Me>('GET', '/api/me'),
  signIn: (email: string, password: string, rememberMe: boolean) =>
    request<SignInResult>('POST', '/api/auth/sign-in/email', { email, password, rememberMe }),
  signInOwner: (password: string, rememberMe: boolean) =>
    request<SignInResult>('POST', '/api/owner/sign-in', { password, rememberMe }),
  // The second step at sign-in (M31): a code from the app, or a recovery code.
  signInCode: (code: string, trustDevice: boolean) =>
    request('POST', '/api/auth/two-factor/verify-totp', { code, trustDevice }),
  signInRecoveryCode: (code: string, trustDevice: boolean) =>
    request('POST', '/api/auth/two-factor/verify-backup-code', { code, trustDevice }),
  passkeyChallenge: () =>
    request<Record<string, unknown>>('GET', '/api/auth/passkey/generate-authenticate-options'),
  signInPasskey: (response: unknown) =>
    request('POST', '/api/auth/passkey/verify-authentication', { response }),
  /** `form` is the bot guard's signed time; `website` the field only bots fill (M35). */
  signUp: (input: {
    name: string;
    email: string;
    password: string;
    form?: string | undefined;
    website?: string | undefined;
  }) => request('POST', '/api/auth/sign-up/email', input),
  joinForm: () => request<{ token: string }>('GET', '/api/join-form'),
  signInLink: (email: string) => request('POST', '/api/auth/sign-in/magic-link', { email }),
  sendConfirmation: (email: string) =>
    request('POST', '/api/auth/send-verification-email', { email }),
  /** Where to send the browser to sign in with a provider. */
  signInWith: (provider: Provider) =>
    request<{ url: string }>('POST', '/api/auth/sign-in/social', { provider }),
  signOut: () => request('POST', '/api/auth/sign-out', {}),

  // Invitations and password links, opened from a link without signing in.
  invitation: (token: string) =>
    request<{
      email: string | null;
      role: UserRole;
      expiresAt: string;
      /** For a deck's invitation (M23): the deck, the role there, and who sent it. */
      deck: { name: string; role: DeckRole; invitedBy: string | null } | null;
    }>('GET', `/api/invites/${encodeURIComponent(token)}`),
  /**
   * Signs in, unless a deck's link asks for the address to be confirmed first (`confirm`) or an
   * admin has to let them in (`approval`).
   */
  acceptInvitation: (token: string, input: { name: string; email: string; password: string }) =>
    request<{ confirm?: string; approval?: boolean }>(
      'POST',
      `/api/invites/${encodeURIComponent(token)}`,
      input,
    ),
  passwordLinkWorks: (token: string) =>
    request<{ works: boolean }>('POST', '/api/password-link', { token }),
  resetPassword: (token: string, newPassword: string) =>
    request('POST', '/api/auth/reset-password', { token, newPassword }),
  askForPasswordLink: (email: string) =>
    request('POST', '/api/auth/request-password-reset', { email }),

  // Your own account.
  updateName: (name: string) => request('POST', '/api/auth/update-user', { name }),
  changeEmail: (email: string, password: string) =>
    // With mail the address waits for a link sent to it (M46): `pendingEmail` says where.
    request<Me & { pendingEmail?: string }>('PUT', '/api/account/email', { email, password }),
  changePassword: (currentPassword: string, newPassword: string, revokeOtherSessions: boolean) =>
    request('POST', '/api/auth/change-password', {
      currentPassword,
      newPassword,
      revokeOtherSessions,
    }),
  sessions: () => request<Session[]>('GET', '/api/auth/list-sessions'),
  // Connected providers and the address (M35).
  connect: (provider: Provider) =>
    request<{ url: string }>('POST', '/api/auth/link-social', { provider }),
  disconnect: (id: string) => request<null>('DELETE', `/api/account/providers/${id}`),
  confirmEmail: () => request<null>('POST', '/api/account/confirm-email'),
  // Passkeys and the authenticator app (M31).
  myRemoval: () =>
    request<{ decks: number; uploads: number; lastAdmin: boolean }>('GET', '/api/account/removal'),
  deleteMyAccount: (password?: string) =>
    request<null>('POST', '/api/account/delete', { password }),
  signInMethods: () => request<SignInMethods>('GET', '/api/account/sign-in'),
  passkeyOptions: () =>
    request<Record<string, unknown>>('GET', '/api/auth/passkey/generate-register-options'),
  addPasskey: (response: unknown, name: string) =>
    request('POST', '/api/auth/passkey/verify-registration', { response, name }),
  renamePasskey: (id: string, name: string) =>
    request('POST', '/api/auth/passkey/update-passkey', { id, name }),
  removePasskey: (id: string) => request('POST', '/api/auth/passkey/delete-passkey', { id }),
  // Without a password (an account made with a provider or a link, M35) these go without one.
  startApp: (password?: string) =>
    request<{ totpURI: string; backupCodes: string[] }>('POST', '/api/auth/two-factor/enable', {
      password,
    }),
  confirmApp: (code: string) => request('POST', '/api/auth/two-factor/verify-totp', { code }),
  turnOffApp: (password?: string) => request('POST', '/api/auth/two-factor/disable', { password }),
  newRecoveryCodes: (password?: string) =>
    request<{ backupCodes: string[] }>('POST', '/api/auth/two-factor/generate-backup-codes', {
      password,
    }),
  signOutOthers: () => request('POST', '/api/auth/revoke-other-sessions', {}),

  // People, for admins.
  people: () => request<{ users: Person[]; invites: Invitation[] }>('GET', '/api/admin/users'),
  invite: (email: string | null, role: UserRole) =>
    request<{ invite: Invitation; link: string }>('POST', '/api/admin/invites', { email, role }),
  withdrawInvitation: (id: string) => request<null>('DELETE', `/api/admin/invites/${id}`),
  disable: (id: string) => request<Person>('POST', `/api/admin/users/${id}/disable`),
  approve: (id: string) => request<Person>('POST', `/api/admin/users/${id}/approve`),
  /** Gives someone the unlock, or takes back one an admin gave (M52). */
  setUnlocked: (id: string, unlocked: boolean) =>
    request<{ unlocked: Person['unlocked'] }>('PUT', `/api/admin/users/${id}/unlock`, { unlocked }),
  enable: (id: string) => request<Person>('POST', `/api/admin/users/${id}/enable`),
  setRole: (id: string, role: UserRole) =>
    request<Person>('PUT', `/api/admin/users/${id}/role`, { role }),
  passwordLink: (id: string) =>
    request<{ link: string; expiresAt: string; cleared: SecondStep | null }>(
      'POST',
      `/api/admin/users/${id}/password-link`,
    ),
  removal: (id: string) =>
    request<{ decks: number; uploads: number }>('GET', `/api/admin/users/${id}/removal`),
  deletePerson: (id: string) => request<null>('DELETE', `/api/admin/users/${id}`),

  settings: () => request<InstanceSettings>('GET', '/api/settings'),
  decks: () => request<MemberDeck[]>('GET', '/api/decks'),
  deck: (id: string) => request<MemberDeck>('GET', `/api/decks/${id}`),
  createDeck: (input: DeckCreate) => request<MemberDeck>('POST', '/api/decks', input),
  updateDeck: (id: string, patch: DeckPatch) =>
    request<MemberDeck>('PATCH', `/api/decks/${id}`, patch),
  deleteDeck: (id: string) => request<null>('DELETE', `/api/decks/${id}`),
  duplicateDeck: (id: string) => request<MemberDeck>('POST', `/api/decks/${id}/duplicate`),
  yearReview: (year: number) => request<MemberDeck>('POST', '/api/decks/year-review', { year }),
  reorderDecks: (ids: string[]) => request<null>('PUT', '/api/decks/order', { ids }),
  /** A deck's export file, the name the server gave it and whether it is too large to import. */
  exportDeck: async (id: string) => {
    const res = await fetch(`/api/decks/${id}/export`, { credentials: 'same-origin' });
    if (!res.ok) throw errorFrom(res.status, await res.json().catch(() => null));
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1];
    const tooLarge = res.headers.get('x-daymark-too-large');
    return { blob: await res.blob(), name: name ?? 'deck.daymark.zip', tooLarge };
  },
  importDeck: async (file: File) => {
    const res = await fetch('/api/decks/import', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/zip' },
      body: file,
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) throw errorFrom(res.status, body);
    return body as MemberDeck;
  },
  // Import (M39): read a file or link into moments to choose from, then add the chosen ones.
  readImport: (input: ImportRead) => request<ImportPreview>('POST', '/api/import/read', input),
  saveImport: (input: ImportSave) =>
    request<{ deck: string; added: number }>('POST', '/api/import', input),
  updateSettings: (patch: SettingsPatch) =>
    request<InstanceSettings>('PATCH', '/api/settings', patch),

  createEvent: (deck: string, input: EventCreate) =>
    request<DeckEvent>('POST', `/api/decks/${deck}/events`, input),
  updateEvent: (deck: string, id: string, patch: EventPatch) =>
    request<DeckEvent>('PATCH', `/api/decks/${deck}/events/${id}`, patch),
  deleteEvent: (deck: string, id: string) =>
    request<null>('DELETE', `/api/decks/${deck}/events/${id}`),
  duplicateEvent: (deck: string, id: string) =>
    request<DeckEvent>('POST', `/api/decks/${deck}/events/${id}/duplicate`),
  reorderEvents: (deck: string, ids: string[]) =>
    request<null>('PUT', `/api/decks/${deck}/events/order`, { ids }),

  uploadImage: async (file: File) =>
    request<UploadedImage>('POST', '/api/images', undefined, formWith(await uploadable(file))),
  /** A clip as a moving background (M27); with a still, a Live Photo that plays once. */
  uploadVideo: async (file: File, still?: File) => {
    const form = formWith(file);
    // An iPhone's HEIC still goes as a JPEG, as photographs do; if this browser can't convert
    // it, the server uses a frame of the clip instead.
    if (still) form.set('still', await uploadable(still).catch(() => still));
    return request<UploadedImage>('POST', '/api/videos', undefined, form);
  },
  library: () => request<LibraryImage[]>('GET', '/api/library'),
  collections: () => request<LibraryCollection[]>('GET', '/api/library/collections'),
  createCollection: (input: CollectionCreate) =>
    request<LibraryCollection>('POST', '/api/library/collections', input),
  updateCollection: (id: string, patch: CollectionPatch) =>
    request<LibraryCollection>('PATCH', `/api/library/collections/${id}`, patch),
  reorderCollections: (ids: string[]) =>
    request<null>('PUT', '/api/library/collections/order', { ids }),
  reorderCollection: (id: string, ids: string[]) =>
    request<null>('PUT', `/api/library/collections/${id}/order`, { ids }),
  deleteCollection: (id: string, moveTo?: string) =>
    request<null>(
      'DELETE',
      `/api/library/collections/${id}${moveTo ? `?moveTo=${encodeURIComponent(moveTo)}` : ''}`,
    ),
  addToLibrary: async (file: File, collectionId: string, alt: string) =>
    request<LibraryImage>(
      'POST',
      '/api/library',
      undefined,
      formWith(await uploadable(file), { collectionId, alt }),
    ),
  updateLibraryImage: (id: string, patch: LibraryPatch) =>
    request<LibraryImage>('PATCH', `/api/library/${id}`, patch),
  moveLibraryImages: (ids: string[], collectionId: string) =>
    request<null>('POST', '/api/library/move', { ids, collectionId }),
  deleteLibraryImages: (ids: string[]) =>
    request<{ deleted: string[] }>('POST', '/api/library/delete', { ids }),

  // Insights (M22): view counts for the signed-in owner's decks, and the admins' update notice.
  views: () =>
    request<{ from: string; to: string; decks: Record<string, number> }>('GET', '/api/views'),
  deckViews: (id: string) => request<{ days: ViewDay[] }>('GET', `/api/decks/${id}/views`),
  updateStatus: () => request<UpdateStatus>('GET', '/api/admin/update'),
  // Backups (M54).
  backups: () => request<BackupStatus>('GET', '/api/admin/backups'),
  backUp: () => request<BackupRecord>('POST', '/api/admin/backups'),
  restoreBackup: (at: string, confirm: string) =>
    request<{ restoringTo: string }>('POST', '/api/admin/backups/restore', { at, confirm }),
  undoRestore: (confirm: string) => request<null>('POST', '/api/admin/backups/undo', { confirm }),

  // Shared decks (M23): members, adding by email, one-time links, joining and leaving.
  members: (deck: string) =>
    request<{ members: DeckMember[]; invites: DeckInvitation[] }>(
      'GET',
      `/api/decks/${deck}/members`,
    ),
  /** Invites someone by email (M23): mailed to them, or without mail a link to pass on. */
  addMember: (deck: string, email: string, role: DeckRole) =>
    request<{ invite: DeckInvitation; link: string | null; mailed: boolean }>(
      'POST',
      `/api/decks/${deck}/members`,
      { email, role },
    ),
  setMemberRole: (deck: string, user: string, role: DeckRole) =>
    request<null>('PUT', `/api/decks/${deck}/members/${user}`, { role }),
  removeMember: (deck: string, user: string) =>
    request<null>('DELETE', `/api/decks/${deck}/members/${user}`),
  inviteToDeck: (deck: string, role: DeckRole) =>
    request<{ invite: DeckInvitation; link: string }>('POST', `/api/decks/${deck}/invites`, {
      role,
    }),
  withdrawDeckInvite: (deck: string, id: string) =>
    request<null>('DELETE', `/api/decks/${deck}/invites/${id}`),
  joinDeck: (token: string) =>
    request<MemberDeck>('POST', `/api/join/${encodeURIComponent(token)}`),

  // API and integrations (M29): personal access tokens, a deck's webhook, photo search.
  tokens: () => request<ApiToken[]>('GET', '/api/tokens'),
  createToken: (input: TokenCreate) =>
    request<{ token: ApiToken; secret: string }>('POST', '/api/tokens', input),
  /** A one-time code that signs this person in to the Android app (M49). */
  appCode: (challenge: string) =>
    request<{ code: string }>('POST', '/api/app/authorize', { challenge }),
  revokeToken: (id: string) => request<null>('DELETE', `/api/tokens/${id}`),
  webhook: (deck: string) => request<Webhook | null>('GET', `/api/decks/${deck}/webhook`),
  setWebhook: (deck: string, url: string) =>
    request<Webhook>('PUT', `/api/decks/${deck}/webhook`, { url }),
  deleteWebhook: (deck: string) => request<null>('DELETE', `/api/decks/${deck}/webhook`),
  newWebhookSecret: (deck: string) => request<Webhook>('POST', `/api/decks/${deck}/webhook/secret`),
  testWebhook: (deck: string) =>
    request<{ status: number | null; error: string | null }>(
      'POST',
      `/api/decks/${deck}/webhook/test`,
    ),
  searchPhotos: (provider: PhotoProvider, q: string, page: number) =>
    request<{ results: PhotoResult[]; pages: number; page: number }>(
      'GET',
      `/api/photos/search?${new URLSearchParams({ provider, q, page: String(page) }).toString()}`,
    ),
  // Reminders (M24): a member's own, and this browser for notifications.
  reminders: (deck: string) => request<MemberReminders>('GET', `/api/decks/${deck}/reminders`),
  setReminders: (deck: string, prefs: DeckReminders) =>
    request<MemberReminders>('PUT', `/api/decks/${deck}/reminders`, prefs),
  setMomentReminders: (deck: string, event: string, offsets: ReminderOffset[] | null) =>
    request<MemberReminders>('PUT', `/api/decks/${deck}/reminders/${event}`, { offsets }),
  addPushDevice: (subscription: PushSubscriptionJSON) =>
    request<null>('PUT', '/api/push-devices', subscription),
  removePushDevice: (endpoint: string) =>
    request<null>('POST', '/api/push-devices/remove', { endpoint }),
  photoChosen: (id: string) =>
    request<null>('POST', `/api/photos/unsplash/${encodeURIComponent(id)}/download`),

  // Reports and quotas (M38).
  reportTarget: (ref: string) =>
    request<ReportTarget>('GET', `/api/reports/deck/${encodeURIComponent(ref)}`),
  greetingReportTarget: (id: string) =>
    request<ReportTarget>('GET', `/api/reports/greeting/${encodeURIComponent(id)}`),
  report: (input: ReportCreate) => request<null>('POST', '/api/reports', input),
  reports: () => request<ReportQueue>('GET', '/api/admin/reports'),
  actOnReport: (kind: 'deck' | 'greeting', target: string, action: ReportAction) =>
    request<null>('POST', `/api/admin/reports/${kind}/${target}`, { action }),
  releaseDeck: (deck: string) => request<null>('POST', `/api/admin/held/${deck}/release`),
  setReportSummary: (on: boolean) =>
    request<{ summary: boolean }>('PUT', '/api/admin/reports/summary', { on }),
  // The guest book's queue (M32), for a deck's owners and editors.
  guestBook: (deck: string) => request<DeckGuestBook>('GET', `/api/decks/${deck}/guestbook`),
  decideGuestPost: (deck: string, id: string, status: 'approved' | 'hidden') =>
    request<GuestPost>('PATCH', `/api/decks/${deck}/guestbook/${id}`, { status }),
  deleteGuestPost: (deck: string, id: string) =>
    request<null>('DELETE', `/api/decks/${deck}/guestbook/${id}`),
  // Photos from guests (M33): the upload page for a moment, and taking one back.
  guestPhotoPage: (ref: string, moment: string) =>
    request<GuestPhotoPage>(
      'GET',
      `/api/guest-photos/${encodeURIComponent(ref)}/${encodeURIComponent(moment)}`,
    ),
  deleteGuestPhoto: (ref: string, id: string) =>
    request<null>(
      'DELETE',
      `/api/guest-photos/${encodeURIComponent(ref)}/photos/${encodeURIComponent(id)}`,
    ),
  myUsage: () => request<QuotaStatus>('GET', '/api/account/usage'),
  myUnlock: () => request<UnlockStatus>('GET', '/api/account/unlock'),
  usage: () => request<{ quotas: Quotas; usage: Record<string, Usage> }>('GET', '/api/admin/usage'),
};

/** What the report form shows about a deck. */
export type ReportTarget = {
  name: string;
  ref: string;
  member: boolean;
  reported: boolean;
  /** A reported greeting (M32): its words and writer. */
  greeting?: { text: string; name: string };
};

/** The admins' moderation queue. */
export type ReportQueue = {
  open: ReportGroup[];
  held: HeldDeck[];
  /** This admin gets the daily summary. */
  summary: boolean;
  /** Daymark can send mail. */
  mail: boolean;
};

function formWith(file: File, fields: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.set('file', file);
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
}

/**
 * Sends a photo from a guest (M33), saying how far along it is: fetch can't tell an upload's
 * progress, so this one call goes through XMLHttpRequest.
 */
export function uploadGuestPhoto(
  ref: string,
  moment: string,
  file: File,
  caption: string,
  onProgress: (share: number) => void,
): Promise<GuestPost> {
  return uploadable(file).then(
    (photo) =>
      new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(
          'POST',
          `/api/guest-photos/${encodeURIComponent(ref)}/${encodeURIComponent(moment)}`,
        );
        xhr.withCredentials = true;
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) onProgress(e.loaded / e.total);
        };
        xhr.onload = () => {
          let body: unknown;
          try {
            body = JSON.parse(xhr.responseText);
          } catch {
            body = null;
          }
          if (xhr.status >= 200 && xhr.status < 300) resolve(body as GuestPost);
          else reject(errorFrom(xhr.status, body));
        };
        xhr.onerror = () =>
          reject(new ApiError(0, 'Couldn’t reach Daymark. Check your connection.'));
        xhr.send(formWith(photo, caption ? { caption } : {}));
      }),
  );
}

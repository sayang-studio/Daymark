// Builds the Hono app from its adapters: every route of the API, the public pages and the
// management app.
import { randomBytes } from 'node:crypto';

import {
  APP_VERIFIED_PATH,
  DeckCreateSchema,
  DeckPatchSchema,
  SHARING_FIELDS,
  EventCreateSchema,
  EventPatchSchema,
  MAX_IMPORT_TEXT,
  ReorderSchema,
  SettingsPatchSchema,
  YearReviewSchema,
  canArchive,
  canBeDiscoverable,
  startYearProblem,
  countsAsView,
  domainAllowed,
  indexedDeck,
  isDiscoverable,
  opensToVisitors,
  type IndexedDeck,
  viewDay,
  viewDays,
} from '@daymark/core';
import {
  ConflictError,
  MemberError,
  StaleDeckError,
  StaleError,
  createDeck,
  deckRole,
  createEvent,
  deckViewDays,
  deleteDeck,
  deleteEvent,
  discoverableDecks,
  duplicateDeck,
  duplicateEvent,
  findDeckByRef,
  forgetVisitors,
  getDeck,
  getSettings,
  listDecks,
  listCollections,
  listLibrary,
  makeYearInReview,
  memberIds,
  ping,
  recordView,
  viewTotals,
  soleUserEmail,
  reorderDecks,
  reorderEvents,
  updateDeck,
  updateEvent,
  upgradePasswordHash,
  updateSettings,
  keepOpenSessions,
  type DeckUpdate,
  type Db,
  type User,
  forgetUnconfirmed,
  renewUnconfirmed,
  guestPhotoKeys,
  listUsers,
  keepInviters,
} from '@daymark/db';
import {
  calendarEvent,
  calendarIcs,
  programmeCalendar,
  cardPath,
  deckForMember,
  isCovered,
  deckPath,
  embedOptions,
  googleCalendarUrl,
  guestBookOpen,
  guestPhotosFor as guestPhotosAllow,
  guestPhotosOpen,
  KIOSK_DEFAULT,
  kioskVersionPath,
  longDate,
  momentPath,
  momentTitle,
  outlookCalendarUrl,
  presentDeck,
  resolveTheme,
  type Deck,
  type InstanceSettings,
  type MemberDeck,
  type PresentedDeck,
  type PresentedEvent,
} from '@daymark/core';
import { DECK_HEADER, KEEP_HEADER, MOMENT_GONE, SAVE_HEADER, TOKENS } from '@daymark/presentation';
import {
  MAX_UPLOAD_BYTES,
  type CardRenderer,
  type FaceLoader,
  type PhotoCutter,
  type IconRenderer,
  type IconSize,
  type ImagePreparer,
  type ObjectStore,
  type VideoPreparer,
  MAX_VIDEO_BYTES,
} from '@daymark/storage';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { routePath } from 'hono/route';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';

import {
  JOIN_ERRORS,
  MAGIC_LINK_MINUTES,
  SIGN_IN_PAGE,
  passwordLinkWorks,
  serially,
  sessionUser,
  signUpState,
  signedIn,
  type Auth,
} from './auth';
import {
  UNLOCK_SECONDS,
  addressKey,
  attemptLimiters,
  hashPassword,
  unlockCookieName,
  unlockToken,
  upgradedHash,
  validUnlock,
  verifyPassword,
} from './access';
import { PROVIDERS, type Mode, type ProviderKeys } from './config';
import { joinForms } from './join';
import type { Mailer } from './mail';
import { appAuthorizeApi, appTokenApi } from './app-sign-in';
import { cardInput, cardMaxAge, cardPainter, cardVersion, untilReveal } from './cards';
import { embedScript } from './embed-script';
import type { UpdateStatus } from './update';
import { accountApi, adminApi, inviteApi, type PeopleOptions } from './people';
import { logError } from './log';
import { ADDRESS_RULES, PERSON_RULES, rateLimits, tooMany } from './limits';
import { memberApi, requireRole } from './members';
import { secretBox as makeSecretBox, tokenHasher, type SecretBox } from './secrets';
import { checkImageSources, imageApi, imageSaver, mediaRoute, removeFiles } from './media';
import {
  heldChange,
  moderationApi,
  NEW_DECKS_AN_HOUR,
  quotaGuard,
  reportApi,
  usageApi,
} from './moderation';
import { deckEventsLd } from './discover';
import { deckVersion } from './kiosk';
import { landingPage } from './landing';
import type { SiteFeatures } from './site';
import { guestBookApi, openMoments } from './guestbook';
import { guestPhotoApi } from './guestphotos';
import { mcpApi } from './mcp';
import { nextApi, type Asker } from './next';
import { apiDocsPage, openApiDocument } from './openapi';
import { photoApi, photoProviders, type PhotoKeys } from './photos';
import {
  bearerToken,
  invalidToken,
  TOKEN_PREFIX,
  tokenApi,
  tokenMayReach,
  tokenUser,
} from './tokens';
import { webhookApi, type Fetcher } from './webhooks';
import { importApi } from './import';
import type { VapidKeys } from './push';
import { memberReminderApi, reminderPages, visitorReminderApi } from './reminders';
import { backupApi, backups, type Backups } from './backup-api';
import type { PlayStore } from './play';
import { unlockApi } from './unlock-api';
import { llmsTxt, privacyPage, selfHostingPage, useCasePage } from './content-pages';
import { USE_CASES } from './content';
import { demoDeck } from './demos';
import { MAX_IMPORT_BYTES, transferApi } from './transfer';
import { assetLinks, type AppLinks } from './app-links';
import { printApi } from './print';
import { SITE_FILES, indexable, robotsTxt, sitemapXml } from './seo';
import {
  DEFAULT_ASSETS,
  ADMIN_CSP,
  DATA_CSP,
  EMBED_CSP,
  PAGE_CSP,
  PERMISSIONS_POLICY,
  embedPage,
  deckPage,
  gatePage,
  imageUrl,
  missingPage,
  type DiscoverHead,
  type InstallLinks,
  type PageAssets,
} from './pages';
import { deckIcons, deckManifest, iconPainter, iconSource } from './install';

export type AppOptions = {
  db: Db;
  auth: Auth;
  baseUrl: URL;
  mode: Mode;
  /**
   * The caller's address from the connection, for sign-in rate limits. Leave it out behind a
   * trusted proxy, whose `X-Forwarded-For` then counts.
   */
  clientIp?: (c: Context) => string | undefined;
  /** Serves the built browser files (`/assets`, `/fonts`); left out in tests. */
  staticFiles?: MiddlewareHandler;
  /** The management app's built `index.html`, served for every `/app` address. */
  adminIndex?: string | null;
  assets?: PageAssets;
  /** The clock for rendered countdowns; tests pass their own. */
  now?: () => number;
  /** Signs the cookies that remember a visitor entered a deck's password. */
  secret?: string;
  /** Secrets used before `secret`, newest first (`DAYMARK_OLD_SECRETS`, M42). */
  oldSecrets?: readonly string[];
  /** Seals what is stored and read back (M42); by default made from the secrets above. */
  secretBox?: SecretBox;
  /** Where images are kept; without one, uploads answer 503 and `/media` 404. */
  store?: ObjectStore | null;
  /** Resizes uploads: sharp on Node, Cloudflare Images on Workers. Without it uploads answer 503. */
  prepareImage?: ImagePreparer | null;
  /**
   * Makes a video's sizes and poster (M27): ffmpeg on Node when it is installed, the Media
   * Transformations binding on Workers. Without it, video uploads are off.
   */
  prepareVideo?: VideoPreparer | null;
  /**
   * Mail, when configured: then people may ask for a password link themselves, sign up on their
   * own (their address is confirmed by mail) and ask for a sign-in link (M35).
   */
  mailer?: Mailer | null;
  /** The sign-in providers whose keys are set (M35); only these show and answer. */
  providers?: ProviderKeys;
  /** The Android app that may open this address's links (M49); without one, none may. */
  appLinks?: AppLinks | undefined;
  /** Where people write about their data, shown on `/privacy`. */
  contactEmail?: string | undefined;
  /**
   * Paints link preview cards: sharp on Node, Cloudflare Images on Workers. Without it, links
   * show the deck's first photograph and `/card.jpg` answers 404.
   */
  renderCard?: CardRenderer | null;
  /**
   * Cuts a deck's Home Screen icon from its first photograph (M19): sharp on Node, Cloudflare
   * Images on Workers. Without it, installed decks get Daymark's mark.
   */
  renderIcon?: IconRenderer | null;
  /**
   * Cuts photographs for printed posters (M37): sharp on Node, Cloudflare Images on Workers.
   * Without it, posters print the theme's gradient.
   */
  cutPhoto?: PhotoCutter | null;
  /** Checks Google Play purchases of the unlock (M52); without it nothing can be bought here. */
  play?: PlayStore | null;
  /** Backups (M54): Node's nightly ones or the Worker's; without them admins see there are none. */
  backups?: Backups | null;
  /** The update notice for admins; without it the check answers that it is off. */
  updateStatus?: ((enabled: boolean) => Promise<UpdateStatus>) | null;
  /** The deck fonts' outlines, for the e-ink picture (M29); without them it answers 503. */
  faces?: FaceLoader | null;
  /** Unsplash and Pexels keys (M29); a provider without one is off and never shown. */
  photoKeys?: PhotoKeys;
  /** Calls to other servers (photo search, webhook tests); tests pass their own. */
  fetcher?: Fetcher;
  /**
   * Webhook calls, `fetcher` by default. Node passes `pinnedFetcher`, which refuses local
   * addresses for owners who aren't admins; a Worker can't reach a private network anyway.
   */
  webhookFetcher?: Fetcher;
  /**
   * This Daymark's web push keys (M24), made on first start. Without them there are no
   * reminders: no bell, and the reminder routes answer 404.
   */
  vapid?: VapidKeys | null;
};

type Env = { Variables: { user: User; pending?: boolean } };

/** What a session that still owes a second step (M31) may reach: itself, and its sign-in methods. */
const SECOND_STEP_OPEN = new Set(['/api/me', '/api/account/sign-in']);
/**
 * What a session that owes a second step may ask Better Auth (M31): signing out, adding a first
 * step, and what acts on no session (signing in, password links). Anything else, and any route a
 * later Better Auth adds, is refused, so a password alone can't remove or replace a step.
 */
const SECOND_STEP_AUTH_OPEN = new Set(
  [
    'get-session',
    'sign-out',
    'sign-in/email',
    'sign-up/email',
    'request-password-reset',
    'reset-password',
    'passkey/generate-register-options',
    'passkey/verify-registration',
    'passkey/generate-authenticate-options',
    'passkey/verify-authentication',
    'two-factor/enable',
    'two-factor/verify-totp',
    'two-factor/verify-backup-code',
    // Signing in again another way (M35) acts on no session: it makes a new one, which a provider
    // or a link can't make complete without the code from an app (`auth.ts`). Linking and
    // unlinking providers act on the session, so they stay closed.
    'sign-in/social',
    ...PROVIDERS.map((provider) => `callback/${provider}`),
    'sign-in/magic-link',
    'magic-link/verify',
    'verify-email',
  ].map((path) => `/api/auth/${path}`),
);

const SignUpSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    email: z.email().max(254),
    password: z.string().min(10).max(256),
    /** The bot guard's hidden field (M35): people leave it empty. */
    website: z.string().max(500).optional(),
    /** The bot guard's signed time, from `/api/join-form`. */
    form: z.string().max(200).optional(),
  })
  .strict();

const OwnerSignInSchema = z
  .object({ password: z.string().min(1).max(256), rememberMe: z.boolean().optional() })
  .strict();

const notFound = () => new HTTPException(404, { message: 'Not found' });

/** Reads a JSON body against a schema; only `application/json`, so a plain form can't post. */
async function body<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  if (!c.req.header('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new HTTPException(415, { message: 'Send JSON' });
  }
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: 'The body is not valid JSON' });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const res = Response.json(
      {
        error: 'Some fields are not valid',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
      { status: 400 },
    );
    throw new HTTPException(400, { res });
  }
  return parsed.data;
}

/** How long caches keep an embed and its script: a change of access shows within minutes. */
const EMBED_MAX_AGE = 300;

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function createApp({
  db,
  auth,
  baseUrl,
  mode,
  clientIp,
  staticFiles,
  adminIndex = null,
  assets = DEFAULT_ASSETS,
  now = () => Date.now(),
  store = null,
  prepareImage = null,
  prepareVideo = null,
  mailer = null,
  renderCard = null,
  renderIcon = null,
  cutPhoto = null,
  updateStatus = null,
  backups: backupsGiven = null,
  play = null,
  faces = null,
  photoKeys = {},
  fetcher = (request) => fetch(request),
  webhookFetcher = fetcher,
  vapid = null,
  providers = {},
  contactEmail,
  appLinks,
  secret = randomBytes(32).toString('base64url'),
  oldSecrets = [],
  secretBox: box = makeSecretBox(secret, oldSecrets),
}: AppOptions): Hono<Env> {
  const app = new Hono<Env>();
  // Tokens and invitation links are stored as a peppered hash (M42).
  const hashToken = tokenHasher(secret, oldSecrets);
  // The tries and mails routes hold back, counted in the database (M51).
  const limits = attemptLimiters(db, hashToken, now);
  // Storage, decks, photographs and videos per person (M38), and how fast decks are made.
  const quotas = quotaGuard(db, store, limits('new-deck', NEW_DECKS_AN_HOUR, 3600_000));

  /**
   * Who is asking, for rate limits: the connection's address, or behind a trusted proxy the
   * address that proxy added last to `X-Forwarded-For` (earlier entries are the client's own say).
   */
  const visitorIp = (c: Context): string =>
    clientIp?.(c) ?? c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim() ?? 'unknown';

  // `same-origin`, not Hono's `no-referrer`: under `no-referrer` browsers send `Origin: null`
  // with the gate's form, which the cross-site check below must refuse. Other sites still get
  // no referrer.
  // An embedded countdown (M14) may be framed and its script loaded by any site; nothing else.
  const siteHeaders = secureHeaders({ referrerPolicy: 'same-origin' });
  /** Requests whose answer other sites may frame: the kiosk of a deck shared by link. */
  const framable = new WeakSet<Request>();
  const embedHeaders = secureHeaders({
    referrerPolicy: 'same-origin',
    xFrameOptions: false,
    crossOriginResourcePolicy: 'cross-origin',
  });
  app.use('*', async (c, next) => {
    if (/^\/e\/[^/]+\/[^/]+$/.test(c.req.path) || c.req.path === '/embed.js') {
      return embedHeaders(c, next);
    }
    await siteHeaders(c, next);
    // The kiosk of a deck anyone with the link may open, which the route marks: framed like an embed.
    if (framable.has(c.req.raw)) {
      c.res.headers.delete('X-Frame-Options');
      c.res.headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
    }
  });
  // Every page has a content policy (M42): the one a route set, or the public pages' (the
  // management app its own), and JSON a policy that loads nothing.
  app.use('*', async (c, next) => {
    await next();
    const headers = c.res.headers;
    headers.set('Permissions-Policy', PERMISSIONS_POLICY);
    if (headers.has('Content-Security-Policy')) return;
    const type = headers.get('Content-Type') ?? '';
    if (type.startsWith('text/html')) {
      const admin = c.req.path === '/app' || c.req.path.startsWith('/app/');
      headers.set('Content-Security-Policy', admin ? ADMIN_CSP : PAGE_CSP);
    } else if (type.startsWith('application/json')) {
      headers.set('Content-Security-Policy', DATA_CSP);
    }
  });
  // Anything but a read may change what search engines find.
  app.use('*', async (c, next) => {
    await next();
    if (c.req.method === 'GET' || c.req.method === 'HEAD') return;
    robots.forget();
    sitemap.forget();
  });
  // JSON bodies stay small; only image uploads may be large.
  const smallBody = bodyLimit({ maxSize: 1024 * 1024 });
  const uploadBody = bodyLimit({ maxSize: MAX_UPLOAD_BYTES + 64 * 1024 });
  const importBody = bodyLimit({ maxSize: MAX_IMPORT_BYTES });
  const calendarBody = bodyLimit({ maxSize: 2 * MAX_IMPORT_TEXT + 64 * 1024 });
  const videoBody = bodyLimit({ maxSize: MAX_VIDEO_BYTES + MAX_UPLOAD_BYTES + 64 * 1024 });
  app.use('/api/*', (c, next) => {
    if (c.req.method !== 'POST') return smallBody(c, next);
    if (/^\/api\/(images|library)$/.test(c.req.path)) return uploadBody(c, next);
    // A guest's photo (M33): the upload itself, not its other routes.
    if (/^\/api\/guest-photos\/[^/]+\/[^/]+$/.test(c.req.path)) return uploadBody(c, next);
    if (c.req.path === '/api/videos') return videoBody(c, next);
    if (c.req.path === '/api/decks/import') return importBody(c, next);
    // A calendar or contacts file as JSON text (M39): its limit, plus room for escaping.
    if (c.req.path === '/api/import/read') return calendarBody(c, next);
    return smallBody(c, next);
  });
  // Sessions are cookies, so a change must come from Daymark's own pages, not another site. A
  // request with a token is exempt: it never uses the cookie, and a browser can't add one itself.
  app.use('/api/*', async (c, next) => {
    if (UNSAFE.has(c.req.method) && !bearerToken(c)?.startsWith(TOKEN_PREFIX)) {
      const origin = c.req.header('origin');
      const site = c.req.header('sec-fetch-site');
      if ((origin && origin !== baseUrl.origin) || site === 'cross-site') {
        return c.json({ error: 'Cross-site request refused' }, 403);
      }
    }
    await next();
  });
  // Rate limits per address before anyone is known (M42); a request whose address is unknown
  // isn't put in one shared bucket with every other.
  const addressLimits = rateLimits(ADDRESS_RULES);
  app.use('/api/*', async (c, next) => {
    const ip = visitorIp(c);
    const wait =
      ip === 'unknown' ? null : addressLimits(addressKey(ip), c.req.method, c.req.path, now());
    if (wait !== null) return tooMany(c, wait);
    await next();
  });

  app.onError((error, c) => {
    if (error instanceof HTTPException) {
      return error.res ?? c.json({ error: error.message }, error.status);
    }
    if (error instanceof ConflictError)
      return c.json({ error: error.message, code: error.code }, 409);
    // Someone saved the moment since this change began (M23): send theirs back, apply nothing.
    if (error instanceof StaleError) {
      return c.json({ error: error.message, code: 'stale', event: error.event }, 409);
    }
    if (error instanceof StaleDeckError) {
      return c.json({ error: error.message, code: 'stale', deck: forMember(error.deck) }, 409);
    }
    if (error instanceof MemberError) {
      return c.json({ error: error.message, code: error.code }, error.code === 'maker' ? 403 : 409);
    }
    logError(`${c.req.method} ${routePath(c)}`, error);
    return c.json({ error: 'Something went wrong' }, 500);
  });
  app.notFound((c) => c.json({ error: 'Not found' }, 404));

  if (staticFiles) {
    app.use('/assets/*', staticFiles);
    app.use('/fonts/*', staticFiles);
    app.use('/app/assets/*', staticFiles);
    for (const path of SITE_FILES) app.use(path, staticFiles);
  }

  // What search engines may read follows the instance setting. Both files load every discoverable
  // deck, so they are remembered for five minutes, and forgotten at once when anything is saved:
  // a deck its owner takes back is out of them in the same moment.
  const remembered = <T>(make: (t: number) => T) => {
    let last: { at: number; value: T } | null = null;
    return {
      get: () => {
        const t = now();
        if (!last || t < last.at || t - last.at >= 5 * 60_000) last = { at: t, value: make(t) };
        return last.value;
      },
      forget: () => (last = null),
    };
  };
  const robots = remembered(() => {
    const settings = getSettings(db);
    const decks = settings.discoverableDecks
      ? discoverableDecks(db).map((deck) => deckPath(deck.slug ?? deck.id))
      : [];
    return robotsTxt(baseUrl, settings, decks);
  });
  // Android asks for it when the app is installed or updated, and takes no redirect.
  app.get('/.well-known/assetlinks.json', (c) => {
    if (!appLinks) return c.notFound();
    c.header('Cache-Control', 'no-cache');
    return c.json(assetLinks(appLinks));
  });
  // The verified way back from signing in to the app, when a browser kept it: the management app
  // has the page. The code sits behind `#`, which never comes here and follows the redirect.
  app.get(APP_VERIFIED_PATH, (c) => {
    if (!appLinks) return c.notFound();
    c.header('Cache-Control', 'no-store');
    return c.redirect(`/app${APP_VERIFIED_PATH}`);
  });
  const sitemap = remembered((t) => {
    const settings = getSettings(db);
    const decks = settings.discoverableDecks
      ? discoverable(t).map(({ ref, entry }) => ({
          path: deckPath(ref),
          image: paint
            ? cardPath(ref, entry.next?.id ?? null)
            : // Without a card, only a picture elsewhere: robots.txt keeps crawlers out of `/media/`.
              entry.image?.source.kind === 'url'
              ? imageUrl(entry.image.source)
              : null,
        }))
      : [];
    return sitemapXml(baseUrl, settings, decks);
  });
  app.get('/robots.txt', (c) => {
    c.header('Cache-Control', 'no-cache');
    return c.text(robots.get());
  });
  app.get('/sitemap.xml', (c) => {
    const xml = sitemap.get();
    if (!xml) return c.notFound();
    c.header('Cache-Control', 'no-cache');
    return c.body(xml, 200, { 'Content-Type': 'application/xml; charset=utf-8' });
  });

  // The management app: one page for every /app address; it signs in and routes on its own.
  const adminPage = (c: Context) => {
    // A file that isn't there (an old build's script) is missing, not the app.
    if (/\.[A-Za-z0-9]+$/.test(c.req.path)) return c.notFound();
    if (!adminIndex) return c.text('The management app is not built. Run `pnpm build`.', 503);
    c.header('Cache-Control', 'no-cache');
    return c.html(adminIndex);
  };
  app.get('/app', adminPage);
  app.get('/app/*', adminPage);
  // What the public pages may promise (M40): what an admin left on and the server can do.
  const siteFeatures = (settings: InstanceSettings): SiteFeatures => ({
    reminders: !!vapid,
    mail: !!(vapid && mailer),
    guestBooks: settings.guestBooks,
    guestPhotos: settings.guestBooks && settings.guestPhotos,
    mcp: settings.mcp,
    providers: PROVIDERS.filter((p) => providers[p]),
    video: !!(store && prepareImage && prepareVideo),
    images: {
      uploads: settings.imageSources.uploads && !!store,
      library: settings.imageSources.library && !!store,
      urls: settings.imageSources.urls,
    },
    androidApp: play?.listing ?? null,
  });

  // The front door: the landing page, or the management app when an admin switched it off.
  app.get('/', (c) => {
    const settings = getSettings(db);
    if (!settings.landingPage) return c.redirect('/app', 302);
    const indexed = indexable(settings);
    c.header('Cache-Control', 'no-cache');
    c.header('Content-Security-Policy', PAGE_CSP);
    if (!indexed) c.header('X-Robots-Tag', 'noindex, nofollow');
    return c.html(
      landingPage({
        signUp: signUpState(db, mode, !!mailer),
        now: now(),
        assets,
        baseUrl,
        indexed,
        features: siteFeatures(settings),
      }),
    );
  });

  // The content pages (M13) go with the landing page: off with it, and indexed only with it.
  const sitePage = (c: Context) => {
    const settings = getSettings(db);
    if (!settings.landingPage) return null;
    const indexed = indexable(settings);
    c.header('Cache-Control', 'no-cache');
    c.header('Content-Security-Policy', PAGE_CSP);
    if (!indexed) c.header('X-Robots-Tag', 'noindex, nofollow');
    return {
      settings,
      options: {
        canJoin: signUpState(db, mode, !!mailer) !== 'closed',
        baseUrl,
        indexed,
        assets,
      },
    };
  };
  const useCase = (c: Context) =>
    Object.hasOwn(USE_CASES, c.req.param('kind') ?? '')
      ? USE_CASES[c.req.param('kind') as keyof typeof USE_CASES]
      : null;
  app.get('/llms.txt', (c) => {
    if (!indexable(getSettings(db))) return c.notFound();
    c.header('Cache-Control', 'no-cache');
    return c.body(llmsTxt(baseUrl), 200, { 'Content-Type': 'text/markdown; charset=utf-8' });
  });
  app.get('/self-hosting', (c) => {
    const page = sitePage(c);
    if (!page) return c.redirect('/app', 302);
    return c.html(selfHostingPage(page.options));
  });
  // Sign-in providers link to the privacy policy, so it stays up with the landing page off.
  app.get('/privacy', (c) => {
    const settings = getSettings(db);
    const indexed = settings.landingPage && indexable(settings);
    c.header('Cache-Control', 'no-cache');
    c.header('Content-Security-Policy', PAGE_CSP);
    if (!indexed) c.header('X-Robots-Tag', 'noindex, nofollow');
    return c.html(
      privacyPage(
        { canJoin: signUpState(db, mode, !!mailer) !== 'closed', baseUrl, indexed, assets },
        {
          contactEmail,
          providers: PROVIDERS.filter((p) => providers[p]),
          backupDays: backupsGiven?.control?.keepDays,
          unlock: getSettings(db).unlock.on && !!play,
        },
      ),
    );
  });
  app.get('/countdown/:kind', (c) => {
    const kind = useCase(c);
    if (!kind) return c.notFound();
    const page = sitePage(c);
    if (!page) return c.redirect('/app', 302);
    const t = now();
    const deck = presentDeck(demoDeck(kind, listLibrary(db), t), page.settings, t);
    return c.html(useCasePage(kind, deck, t, page.options));
  });
  // The demo deck alone, for the use-case page's frame and its full-screen link.
  app.get('/countdown/:kind/demo', (c) => {
    const kind = useCase(c);
    if (!kind) return c.notFound();
    const settings = getSettings(db);
    if (!settings.landingPage) return c.redirect('/app', 302);
    pageHeaders(c);
    const t = now();
    return c.html(
      deckPage({
        deck: presentDeck(demoDeck(kind, listLibrary(db), t), settings, t),
        now: t,
        url: new URL(c.req.path, baseUrl),
        assets,
      }),
    );
  });

  // A public deck. Its members (M23) always see it, signed in. Visitors see it while it is
  // enabled and shared by link, or by link and password once they have entered it; anything else
  // looks exactly like a missing deck.
  const pageHeaders = (c: Context) => {
    c.header('Cache-Control', 'private, no-cache');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('Content-Security-Policy', PAGE_CSP);
  };
  const visitorView = async (c: Context) => {
    const found = findDeckByRef(db, c.req.param('ref') ?? '');
    if (!found) return { found: null, isMember: false };
    const user = await sessionUser(auth, db, c.req.raw);
    return { found, isMember: !!user && deckRole(db, user.id, found.deck.id) !== null };
  };
  const unlocked = (c: Context, deckId: string, passwordHash: string) =>
    validUnlock(secret, deckId, passwordHash, getCookie(c, unlockCookieName(deckId)));
  /** The address asked for, with its query (a moment's `?alone`). */
  const here = (c: Context) => `${c.req.path}${new URL(c.req.url).search}`;
  const gate = (c: Context, found: { deck: Deck }, error: string | null, status: 200 | 401 | 429) =>
    c.html(
      gatePage({
        name: found.deck.name,
        moments: found.deck.events.filter((e) => e.visible).length,
        action: here(c),
        error,
        assets,
        image: gateImage(c),
        theme: resolveTheme(getSettings(db).defaultTheme, found.deck.theme),
      }),
      status,
    );

  /**
   * Whether this visitor may see a deck: its members always; others while it is enabled and
   * shared by link, or by password once they have entered it (`gate` until then).
   */
  const deckAccess = async (c: Context) => {
    const { found, isMember } = await visitorView(c);
    const deck = found?.deck;
    const shared =
      !!deck &&
      opensToVisitors(deck) &&
      (deck.access === 'link' || (deck.access === 'password' && !!found?.passwordHash));
    if (!found || !deck || (!isMember && !shared)) return { found: null, isMember, gate: false };
    const gated =
      !isMember &&
      deck.access === 'password' &&
      !!found.passwordHash &&
      !unlocked(c, deck.id, found.passwordHash);
    return { found, isMember, gate: gated };
  };

  // “Add to calendar” on a deck's moments (M17). The feed is offered only for decks shared by
  // link: a calendar app can't get past the password gate.
  const ref = (c: Context) => encodeURIComponent(c.req.param('ref') ?? '');
  const deckUrl = (c: Context) => new URL(`/d/${ref(c)}`, baseUrl).href;
  const toCalendar = (c: Context, event: PresentedEvent) =>
    calendarEvent(event, `${event.id}@${baseUrl.hostname}`, deckUrl(c));
  // A moment and the items of its day (M34), each a calendar event of its own.
  const withProgramme = (c: Context, event: PresentedEvent) => [
    toCalendar(c, event),
    ...programmeCalendar(event, `${event.id}@${baseUrl.hostname}`, deckUrl(c)),
  ];
  const calendarFor = (c: Context, deck: Deck, t: number) => ({
    links: (event: PresentedEvent) => {
      const e = toCalendar(c, event);
      return {
        ics: `/d/${ref(c)}/calendar/${encodeURIComponent(event.id)}.ics`,
        google: googleCalendarUrl(e),
        outlook: outlookCalendarUrl(e, t),
      };
    },
    feed:
      opensToVisitors(deck) && deck.access === 'link'
        ? new URL(`/d/${ref(c)}/calendar.ics`, baseUrl).href
        : null,
  });
  const icsFile = (c: Context, body: string, filename: string | null) => {
    c.header('Content-Type', 'text/calendar; charset=utf-8');
    if (filename) c.header('Content-Disposition', `attachment; filename="${filename}"`);
    return c.body(body);
  };

  // Decks search engines may find (M30), as the sitemap lists them: built from the presented
  // deck, so a covered moment never shows.
  const discoverable = (t: number) => {
    const settings = getSettings(db);
    return discoverableDecks(db).map((deck) => ({
      ref: deck.slug ?? deck.id,
      entry: indexedDeck(presentDeck(deck, settings, t), t),
    }));
  };
  const discoverHead = (deck: Deck, entry: IndexedDeck): DiscoverHead => {
    const ref = deck.slug ?? deck.id;
    return {
      canonical: new URL(deckPath(ref), baseUrl).href,
      structuredData: deckEventsLd(entry, ref, baseUrl, (id) => (paint ? cardPath(ref, id) : null)),
    };
  };

  /** A line only the deck's members see on its page, saying who else can open it. */
  const ownerNotice = (deck: Deck, isMember: boolean, t: number): string | null => {
    if (!isMember) return null;
    const who = memberIds(db, deck.id).length > 1 ? 'Only its members' : 'Only you';
    // An admin holds it after reports (M38): the owners are told what, never by whom.
    if (deck.moderation?.action === 'disabled') {
      return `${who} can see this deck: an admin disabled it after reports.`;
    }
    if (!deck.enabled) return `${who} can see this deck: it is disabled.`;
    if (!opensToVisitors(deck)) return `${who} can see this deck: it is archived, its link closed.`;
    if (deck.access === 'private') return `${who} can see this deck: it is private.`;
    if (deck.access === 'password') return 'Visitors need the password; you don’t.';
    // Members see the cover too (M25), so this page shows what everyone else sees.
    if (deck.events.some((e) => e.visible && isCovered(e, t))) {
      return 'Surprises stay covered here until they are revealed, for you too.';
    }
    return null;
  };

  // Link previews (M15): a card for the deck and for each moment, under a version that changes
  // with what the card shows, so a messenger that keeps pictures by address fetches the new one.
  const paint = renderCard ? cardPainter(renderCard, store) : null;
  const cardUrl = async (
    c: Context,
    deck: Deck,
    presented: PresentedDeck,
    event: PresentedEvent | null,
    eventId: string | null,
    t: number,
  ) => {
    if (!paint) {
      const first =
        (event ?? presented.events[presented.opening])?.images[0] ?? presented.backdrop?.images[0];
      return first ? new URL(imageUrl(first.source), baseUrl).href : null;
    }
    const version = await cardVersion(cardInput(deck, presented, event, t));
    return new URL(`${cardPath(c.req.param('ref') ?? '', eventId)}?v=${version}`, baseUrl).href;
  };
  /** The neutral card a password deck's gate shows in link previews. */
  const gateImage = (c: Context) =>
    paint ? new URL(cardPath(c.req.param('ref') ?? ''), baseUrl).href : null;

  // A daily total, nothing about the visitor (docs/brief.md); a member's own look isn't one.
  // HEAD (monitors, prefetch checks) isn't a visit; a failed count never takes the page down.
  const countView = (c: Context, deckId: string, isMember: boolean, t: number) => {
    if (c.req.method !== 'GET' || isMember || !countsAsView(c.req.header('user-agent'))) return;
    // The offline worker asking for a page the visitor already opened, to keep it.
    if (c.req.header(SAVE_HEADER)) return;
    try {
      recordView(db, deckId, viewDay(t));
    } catch (error) {
      logError('Couldn’t count a view', error);
    }
  };

  // A deck on the Home Screen and offline (M19). Only a deck anyone with the link may open is
  // marked for the offline worker to keep (docs/brief.md); every other answer makes it drop it.
  const keepable = (deck: Deck) => opensToVisitors(deck) && deck.access === 'link';
  const markKeepable = (c: Context, deck: Deck) => {
    if (!keepable(deck)) return;
    c.header(KEEP_HEADER, 'keep');
    c.header(DECK_HEADER, deck.id);
  };
  // The bell (M24): visitors of a deck anyone with the link may open can ask for reminders, unless
  // it is archived (M26): its moments have all been.
  const remindersFor = (c: Context, deck: Deck) => {
    if (!vapid || !keepable(deck) || deck.archived) return null;
    const ref = c.req.param('ref') ?? '';
    return {
      action: `/api/public/decks/${encodeURIComponent(ref)}/reminders`,
      publicKey: vapid.publicKey,
      mail: !!mailer,
      key: deck.id,
    };
  };
  // “Report this deck” (M38): for visitors of a deck anyone with the link opens; its members
  // change it instead. The form is the management app's, which asks them to sign in first.
  const reportFor = (c: Context, deck: Deck, isMember: boolean) =>
    isMember || !keepable(deck)
      ? null
      : `/app/report/${encodeURIComponent(c.req.param('ref') ?? '')}`;
  const paintIcon = renderIcon && store ? iconPainter(renderIcon, store) : null;
  const installFor = async (c: Context, presented: PresentedDeck): Promise<InstallLinks> => {
    const path = deckPath(c.req.param('ref') ?? '');
    const icons = paintIcon ? await deckIcons(path, iconSource(presented)) : null;
    return {
      deckPath: path,
      manifest: `${path}/manifest.webmanifest`,
      appleIcon: icons?.path(180) ?? '/apple-touch-icon.png',
      title: presented.name,
    };
  };

  // The guest book (M32) while the instance and the deck allow it; the sheet reads it as JSON.
  const guestBookFor = (c: Context, deck: Deck, settings: InstanceSettings) => {
    if (!guestBookOpen(deck, settings)) return null;
    const ref = encodeURIComponent(c.req.param('ref') ?? '');
    return { source: `/d/${ref}/guestbook.json`, action: `/api/guestbook/${ref}` };
  };

  // “Add photos” (M33) on the moments that take them: open (not covered), and chosen if the deck
  // chose. The upload page itself is in the management app, behind a session.
  const guestPhotosFor = (
    c: Context,
    deck: Deck,
    events: readonly { id: string }[],
    settings: InstanceSettings,
  ) => {
    if (!guestPhotosOpen(deck, settings)) return null;
    const open = new Set(openMoments(db, deck, now()));
    const ids = events.map((e) =>
      open.has(e.id) && guestPhotosAllow(deck, settings, e.id) ? e.id : '',
    );
    if (!ids.some(Boolean)) return null;
    const ref = encodeURIComponent(c.req.param('ref') ?? '');
    return { base: `/app/guest-photos/${ref}/`, ids };
  };

  app.get('/d/:ref', async (c) => {
    pageHeaders(c);
    const { found, isMember, gate: gated } = await deckAccess(c);
    if (!found) return c.html(missingPage(assets), 404);
    if (gated) return gate(c, found, null, 200);
    const deck = found.deck;
    const t = now();
    const settings = getSettings(db);
    const presented = presentDeck(deck, settings, t);
    const opening = presented.events[presented.opening] ?? null;
    const count = presented.events.length;
    // TV and kiosk mode (M36): the same deck, behind the same access, for a screen on the wall.
    // It reloads itself every day and after changes, so it isn't counted as a visit.
    const kiosk =
      c.req.query('kiosk') === undefined
        ? null
        : {
            seconds: deck.kioskSeconds ?? KIOSK_DEFAULT,
            version: await deckVersion(presented, deck.kioskSeconds ?? KIOSK_DEFAULT),
            poll: kioskVersionPath(c.req.param('ref')),
          };
    if (!kiosk) countView(c, deck.id, isMember, t);
    markKeepable(c, deck);
    // A discoverable deck (M30) may be indexed, under its short link when it has one; its kiosk
    // address never is.
    const discover =
      !kiosk && isDiscoverable(deck, settings)
        ? discoverHead(deck, indexedDeck(presented, t))
        : null;
    if (discover) c.header('X-Robots-Tag', undefined);
    const page = deckPage({
      discover,
      deck: presented,
      now: t,
      url: new URL(c.req.path, baseUrl),
      assets,
      kiosk,
      // A screen on the wall shows no buttons and no notes, the owner's included.
      notice: kiosk ? null : ownerNotice(deck, isMember, t),
      calendar: kiosk ? null : calendarFor(c, deck, t),
      install: await installFor(c, presented),
      reminders: kiosk ? null : remindersFor(c, deck),
      // Visitors of a deck anyone with the link opens may report it (M38); members change it.
      reportHref: kiosk ? null : reportFor(c, deck, isMember),
      guestBook: kiosk ? null : guestBookFor(c, deck, settings),
      guestPhotos: kiosk ? null : guestPhotosFor(c, deck, presented.events, settings),
      share: {
        title: deck.name,
        description:
          deck.description ||
          [
            count === 1
              ? 'One moment to look forward to.'
              : `${String(count)} moments to look forward to.`,
            opening ? `Next: ${momentTitle(opening, t)}.` : '',
          ]
            .filter(Boolean)
            .join(' '),
        image: await cardUrl(c, deck, presented, opening, null, t),
        url: new URL(deckPath(c.req.param('ref')), baseUrl).href,
      },
    });
    // A kiosk of a deck anyone with the link may open fits in a dashboard elsewhere, such as Home
    // Assistant's: it has no buttons and shows members and visitors the same. Nothing else may,
    // so it is marked only once the page is made, never an error.
    if (kiosk && opensToVisitors(deck) && deck.access === 'link') {
      c.header('Content-Security-Policy', EMBED_CSP);
      framable.add(c.req.raw);
    }
    return c.html(page);
  });

  /** A card for a deck (`eventId` null: its opening moment) or one of its moments. */
  const card = async (c: Context, eventId: string | null) => {
    c.header('X-Robots-Tag', 'noindex, nofollow');
    const { found, isMember } = await visitorView(c);
    const deck = found?.deck;
    const shared =
      !!deck &&
      opensToVisitors(deck) &&
      (deck.access === 'link' || (deck.access === 'password' && !!found?.passwordHash));
    if (!paint || !found || !deck || (!isMember && !shared)) return c.body(null, 404);
    const t = now();
    const settings = getSettings(db);
    // A discoverable deck's cards are its pictures in search results (M30).
    if (isDiscoverable(deck, settings)) c.header('X-Robots-Tag', undefined);
    const presented = presentDeck(deck, settings, t);
    const event = eventId
      ? (presented.events.find((e) => e.id === eventId) ?? null)
      : (presented.events[presented.opening] ?? null);
    // A password deck's card is the same for any address, so it tells nobody which moments exist.
    if (eventId && !event && deck.access !== 'password') return c.body(null, 404);
    const input = cardInput(deck, presented, event, t);
    const etag = `"${await cardVersion(input)}"`;
    // Only a deck anyone may open is cached on the way; a member's own look stays private.
    c.header(
      'Cache-Control',
      shared ? `public, max-age=${String(cardMaxAge(input, t))}` : 'private, no-store',
    );
    c.header('ETag', etag);
    if (c.req.header('if-none-match') === etag) return c.body(null, 304);
    let bytes: Uint8Array;
    try {
      ({ body: bytes } = await paint(input));
    } catch (error) {
      // Nobody should keep a failure under the card's address.
      logError('A link preview card', error);
      c.header('Cache-Control', 'no-store');
      c.header('ETag', undefined);
      return c.body(null, 503);
    }
    c.header('Content-Type', 'image/jpeg');
    return c.body(bytes as Uint8Array<ArrayBuffer>);
  };
  app.get('/d/:ref/card.jpg', (c) => card(c, null));

  // The guest book (M32) and photos from guests (M33) open behind the deck's own access.
  const guestBookAccess = async (c: Context) => {
    const seen = await deckAccess(c);
    return seen.found && !seen.gate ? { deck: seen.found.deck, isMember: seen.isMember } : null;
  };
  // The guest book (M32): the deck page reads it here; people signed in write through /api.
  const guestBook = guestBookApi({
    db,
    now,
    body,
    access: guestBookAccess,
    viewer: (c) => sessionUser(auth, db, c.req.raw),
    store,
  });
  app.route('/d', guestBook.page);

  // What a kiosk (M36) asks every few minutes: the version of the deck it may see, or 404 once it
  // may not (made private, a new password, disabled), so it reloads into the gate or the
  // missing page. Its last part has a dot, so the offline worker leaves it to the network.
  app.get('/d/:ref/kiosk.json', async (c) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    const { found, gate: gated } = await deckAccess(c);
    if (!found || gated) return c.json({ error: 'Not found' }, 404);
    const presented = presentDeck(found.deck, getSettings(db), now());
    const seconds = found.deck.kioskSeconds ?? KIOSK_DEFAULT;
    return c.json({ version: await deckVersion(presented, seconds) });
  });

  // The deck's web app manifest: “Add to Home Screen” opens it full screen under its own name.
  app.get('/d/:ref/manifest.webmanifest', async (c) => {
    c.header('X-Robots-Tag', 'noindex, nofollow');
    const { found, gate: gated } = await deckAccess(c);
    if (!found || gated) return c.json({ error: 'Not found' }, 404);
    const presented = presentDeck(found.deck, getSettings(db), now());
    const path = deckPath(c.req.param('ref'));
    const count = presented.events.length;
    const opening = presented.events[presented.opening] ?? presented.events[0];
    c.header('Cache-Control', 'private, no-cache');
    c.header('Content-Type', 'application/manifest+json');
    return c.body(
      JSON.stringify(
        deckManifest({
          deckPath: path,
          name: presented.name,
          description:
            presented.description ||
            (count === 1
              ? 'One moment to look forward to.'
              : `${String(count)} moments to look forward to.`),
          color: opening?.theme.ink ?? TOKENS.ink,
          icons: paintIcon ? await deckIcons(path, iconSource(presented)) : null,
        }),
      ),
    );
  });

  // Its icons, cut from its first photograph; Daymark's mark without one.
  const icon = (size: IconSize) => async (c: Context) => {
    c.header('X-Robots-Tag', 'noindex, nofollow');
    const { found, gate: gated } = await deckAccess(c);
    if (!found || gated) return c.body(null, 404);
    const source = iconSource(presentDeck(found.deck, getSettings(db), now()));
    const bytes =
      source && paintIcon
        ? await paintIcon(source, size).catch((error: unknown) => {
            logError('A deck icon', error);
            return null;
          })
        : null;
    if (!bytes)
      return c.redirect(size === 180 ? '/apple-touch-icon.png' : `/icon-${String(size)}.png`);
    c.header('Cache-Control', keepable(found.deck) ? 'public, max-age=86400' : 'private, no-store');
    c.header('Content-Type', 'image/png');
    return c.body(bytes as Uint8Array<ArrayBuffer>);
  };
  app.get('/d/:ref/apple-touch-icon.png', icon(180));
  app.get('/d/:ref/icon-192.png', icon(192));
  app.get('/d/:ref/icon-512.png', icon(512));

  // A deck's moments as a calendar feed, for decks shared by link (and their members).
  app.get('/d/:ref/calendar.ics', async (c) => {
    pageHeaders(c);
    const { found, isMember } = await deckAccess(c);
    const deck = found?.deck;
    if (!deck || (!isMember && deck.access !== 'link')) return c.html(missingPage(assets), 404);
    const t = now();
    const presented = presentDeck(deck, getSettings(db), t);
    // A covered moment (M25) stays out: a calendar keeps what it was given past the reveal.
    const body = calendarIcs({
      events: presented.events
        .filter((e) => !e.covered)
        .flatMap((event) => withProgramme(c, event)),
      now: t,
      name: deck.name,
    });
    return icsFile(c, body, null);
  });

  // One moment as an .ics file, after the gate for a password deck.
  app.get('/d/:ref/calendar/:file', async (c) => {
    pageHeaders(c);
    const { found, gate: gated } = await deckAccess(c);
    const id = /^(.+)\.ics$/.exec(c.req.param('file'))?.[1];
    const t = now();
    const event =
      found && !gated && id
        ? presentDeck(found.deck, getSettings(db), t).events.find((e) => e.id === id)
        : undefined;
    if (!event || event.covered) return c.html(missingPage(assets), 404);
    const e = toCalendar(c, event);
    const name = e.title
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    const file = `${name.replace(/^-+|-+$/g, '').slice(0, 60) || 'moment'}.ics`;
    return icsFile(c, calendarIcs({ events: withProgramme(c, event), now: t }), file);
  });

  app.get('/d/:ref/:moment/card.jpg', (c) => card(c, c.req.param('moment')));

  // One moment of a deck (M15): the deck opened on it, or with `?alone` that moment by itself.
  // Access is the deck's; a moment the deck doesn't show is missing.
  app.get('/d/:ref/:moment', async (c) => {
    pageHeaders(c);
    const { found, isMember, gate: gated } = await deckAccess(c);
    if (!found) return c.html(missingPage(assets), 404);
    if (gated) return gate(c, found, null, 200);
    const deck = found.deck;
    const t = now();
    const settings = getSettings(db);
    const presented = presentDeck(deck, settings, t);
    const id = c.req.param('moment');
    const index = presented.events.findIndex((e) => e.id === id);
    const event = presented.events[index];
    if (!event) {
      // No such moment in a deck that is still there: the offline worker forgets this one
      // address and keeps the deck's other pages (M19).
      if (keepable(deck)) c.header(KEEP_HEADER, MOMENT_GONE);
      return c.html(missingPage(assets), 404);
    }
    countView(c, deck.id, isMember, t);
    markKeepable(c, deck);
    const alone = c.req.query('alone') !== undefined;
    const deckRef = c.req.param('ref');
    const page = deckPage({
      deck: alone
        ? { ...presented, events: [event], opening: 0 }
        : { ...presented, opening: index },
      now: t,
      url: new URL(c.req.path, baseUrl),
      assets,
      notice: ownerNotice(deck, isMember, t),
      calendar: calendarFor(c, deck, t),
      install: await installFor(c, presented),
      reminders: remindersFor(c, deck),
      reportHref: reportFor(c, deck, isMember),
      guestBook: guestBookFor(c, deck, settings),
      guestPhotos: guestPhotosFor(c, deck, alone ? [event] : presented.events, settings),
      share: {
        title: momentTitle(event, t),
        description: `${longDate(event.instant, event.timeZone)} · ${deck.name}`,
        image: await cardUrl(c, deck, presented, event, event.id, t),
        url: new URL(momentPath(deckRef, event.id, alone), baseUrl).href,
      },
    });
    return c.html(page);
  });

  // One moment as a countdown for other websites (M14). It answers as to any visitor, whoever
  // asks: only an enabled deck shared by link shows its moment; anything else, a password deck
  // included, gets the same quiet card. Not counted as a view, and kept briefly by caches.
  app.get('/e/:ref/:moment', (c) => {
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('Content-Security-Policy', EMBED_CSP);
    const options = embedOptions(c.req.query('size'), c.req.query('style'));
    const found = findDeckByRef(db, c.req.param('ref'));
    const deck = found?.deck;
    const t = now();
    const settings = getSettings(db);
    const presented =
      deck && opensToVisitors(deck) && deck.access === 'link'
        ? presentDeck(deck, settings, t)
        : undefined;
    const event = presented?.events.find((e) => e.id === c.req.param('moment'));
    if (!deck || !event) {
      c.header('Cache-Control', 'public, max-age=60');
      return c.html(
        embedPage({
          ...options,
          event: null,
          deckName: '',
          now: t,
          href: '',
          creditHref: null,
          assets,
        }),
        404,
      );
    }
    c.header('Cache-Control', `public, max-age=${String(untilReveal(event, t, EMBED_MAX_AGE))}`);
    return c.html(
      embedPage({
        ...options,
        event,
        fallbackImage: presented?.backdrop?.images[0] ?? null,
        deckName: deck.name,
        now: t,
        href: new URL(momentPath(c.req.param('ref'), event.id), baseUrl).href,
        creditHref: settings.embedCredit ? new URL('/', baseUrl).href : null,
        assets,
      }),
    );
  });
  app.get('/embed.js', (c) => {
    c.header('Content-Type', 'text/javascript; charset=utf-8');
    c.header('Cache-Control', `public, max-age=${String(EMBED_MAX_AGE)}`);
    return c.body(embedScript(baseUrl.origin));
  });

  // The gate's form. Wrong passwords are counted per visitor and deck; the right one sets a
  // cookie for this deck alone, valid until the password changes.
  const attempts = limits('deck-password');
  // Each check costs scrypt's memory and time; only a few run at once.
  let verifying = 0;
  const MAX_VERIFYING = 8;
  const unlock = async (c: Context) => {
    pageHeaders(c);
    const origin = c.req.header('origin');
    if ((origin && origin !== baseUrl.origin) || c.req.header('sec-fetch-site') === 'cross-site') {
      return c.text('Cross-site request refused', 403);
    }
    const { found } = await visitorView(c);
    const deck = found?.deck;
    if (
      !found ||
      !deck ||
      !opensToVisitors(deck) ||
      deck.access !== 'password' ||
      !found.passwordHash
    ) {
      return c.html(missingPage(assets), 404);
    }
    const who = `${addressKey(visitorIp(c))}|${deck.id}`;
    // Counted before checking, so parallel guesses can't slip past the limit.
    if (verifying >= MAX_VERIFYING || !(await attempts.take(who))) {
      return gate(c, found, 'Too many tries. Wait a quarter of an hour and try again.', 429);
    }
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const password = typeof form.password === 'string' ? form.password.slice(0, 128) : '';
    const wrong = () =>
      gate(c, found, 'That isn’t the password. Check it with whoever shared the deck.', 401);
    if (!password) return wrong();
    verifying++;
    const right = await verifyPassword(password, found.passwordHash).finally(() => verifying--);
    if (!right) return wrong();
    await attempts.clear(who);
    // A hash from before 1.0 moves up to today's cost now that the password is known (M46); it
    // keeps its salt, so cookies signed since 1.0 stay good; older ones (signed over the whole
    // hash) ask for the password once more. A failed save waits for the next one.
    try {
      const upgraded = await upgradedHash(password, found.passwordHash);
      if (upgraded) upgradePasswordHash(db, deck.id, found.passwordHash, upgraded);
    } catch (error) {
      logError('Couldn’t upgrade a deck password', error);
    }
    // The guest book (M32), photos from guests (M33) and reporting a greeting (M46) are reached
    // under /api, behind the same gate: the cookie goes there too, and nowhere else.
    for (const path of ['/d/', '/api/guestbook/', '/api/guest-photos/', '/api/reports']) {
      setCookie(c, unlockCookieName(deck.id), unlockToken(secret, deck.id, found.passwordHash), {
        path,
        httpOnly: true,
        sameSite: 'Lax',
        secure: baseUrl.protocol === 'https:',
        maxAge: UNLOCK_SECONDS,
      });
    }
    return c.redirect(here(c), 303);
  };
  app.post('/d/:ref', unlock);
  // A moment's address has the same gate; the cookie is the deck's.
  app.post('/d/:ref/:moment', unlock);

  app.get('/media/*', mediaRoute(store, db));

  // For uptime monitors: 503 only when the database fails, which a restart may fix; storage
  // that doesn't answer leaves Daymark up but `degraded`.
  // The storage probe is remembered for 15 seconds, so polling the endpoint can't turn into a
  // stream of requests to the bucket.
  let probed: { at: number; ok: boolean } | null = null;
  const storageAnswers = async (): Promise<boolean> => {
    if (!store) return true;
    if (probed && Date.now() - probed.at < 15_000) return probed.ok;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ok = true;
    try {
      await Promise.race([
        store.get('health/probe'),
        new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('timeout')), 3000))),
      ]);
    } catch {
      ok = false;
    } finally {
      clearTimeout(timer);
    }
    probed = { at: Date.now(), ok };
    return ok;
  };
  app.get('/api/health', async (c) => {
    let database: 'ok' | 'error' = 'ok';
    try {
      ping(db);
    } catch {
      database = 'error';
    }
    const storage: 'ok' | 'error' | 'none' = !store
      ? 'none'
      : (await storageAnswers())
        ? 'ok'
        : 'error';
    const status = database === 'error' ? 'error' : storage === 'error' ? 'degraded' : 'ok';
    c.header('Cache-Control', 'no-store');
    return c.json({ status, database, storage }, database === 'error' ? 503 : 200);
  });

  /** What the sign-in screen needs to know: the mode, who may sign up, and whether mail works. */
  app.get('/api/instance', (c) =>
    c.json({
      mode,
      signUp: signUpState(db, mode, !!mailer),
      baseUrl: baseUrl.origin,
      mail: !!mailer,
      // Sign-in providers with keys (M35), and sign-in links, which need mail.
      providers: PROVIDERS.filter((p) => providers[p]),
      magicLink: !!mailer,
      signUpDomains: getSettings(db).signUpDomains.length > 0,
      photos: photoProviders(photoKeys),
      video: !!(store && prepareImage && prepareVideo),
      mcp: getSettings(db).mcp,
      // Whether the Android app can sign in here (M49); a Daymark without this is too old for it.
      appSignIn: true,
      // Whether that sign-in may end on this address: only when it vouches for the app.
      appLinks: !!appLinks,
      // Whether owners may open a guest book on their decks (M32).
      guestBooks: getSettings(db).guestBooks,
      // Whether owners may take photos from guests on their decks (M33).
      guestPhotos: getSettings(db).guestPhotos,
    }),
  );

  // The API described (M29): OpenAPI for machines, a page for people.
  app.get('/api/openapi.json', (c) => {
    c.header('Cache-Control', 'no-cache');
    return c.json(openApiDocument(baseUrl));
  });
  app.get('/api/docs', (c) => {
    c.header('Cache-Control', 'no-cache');
    c.header('Content-Security-Policy', PAGE_CSP);
    c.header('X-Robots-Tag', 'noindex, nofollow');
    return c.html(
      apiDocsPage({ baseUrl, assets, canJoin: signUpState(db, mode, !!mailer) !== 'closed' }),
    );
  });

  /** Who sends a request: a token's owner, a signed-in person, or nobody. */
  const asker = async (c: Context): Promise<Asker> => {
    const token = bearerToken(c);
    if (token !== null) {
      const found = await tokenUser(db, hashToken, token, new Date(now()));
      return found ? { user: found.user } : 'invalid-token';
    }
    return { user: await sessionUser(auth, db, c.req.raw) };
  };
  app.route('/api/v1', nextApi({ db, baseUrl, now, asker, faces }));

  // The MCP endpoint (M41): its tools call this same app with the caller's token.
  app.use('/mcp', smallBody);
  app.route(
    '/mcp',
    mcpApi({
      db,
      hashToken,
      baseUrl,
      now,
      photos: photoProviders(photoKeys),
      dispatch: async (c, request) => app.fetch(request, c.env),
    }),
  );

  const oneAtATime = serially();
  const forward = (c: Context, request: Request = c.req.raw) => {
    const ip = visitorIp(c);
    if (ip === 'unknown') return auth.handler(request);
    // Better Auth reads X-Forwarded-For; without a proxy, a caller could otherwise pick its own.
    const headers = new Headers(request.headers);
    headers.set('x-forwarded-for', ip);
    return auth.handler(new Request(request, { headers }));
  };

  const jsonRequest = (c: Context, path: string, json: unknown) => {
    const headers = new Headers(c.req.raw.headers);
    headers.set('content-type', 'application/json');
    headers.delete('content-length');
    return new Request(new URL(path, c.req.url), {
      method: 'POST',
      headers,
      body: JSON.stringify(json),
    });
  };
  const people: PeopleOptions = {
    db,
    hashToken,
    limits,
    auth,
    baseUrl,
    mode,
    store,
    body,
    oneAtATime,
    adminsOneAtATime: serially(),
    mailer,
    signIn: (c, email, password) =>
      forward(c, jsonRequest(c, '/api/auth/sign-in/email', { email, password })),
  };
  app.route('/api', inviteApi(people));

  // Reminders (M24): the bell's subscriptions and the page every reminder links to.
  if (vapid) {
    const reminderOptions = { db, baseUrl, now, mailer, vapid, secret, box, body };
    app.route('/api/public', visitorReminderApi({ ...reminderOptions, limits, visitorIp }));
    app.route('/', reminderPages({ db, baseUrl, now, secret, assets }));
  }

  app.use('/api/auth/*', async (c, next) => {
    if (SECOND_STEP_AUTH_OPEN.has(c.req.path)) return next();
    const found = await signedIn(auth, db, c.req.raw);
    if (found?.pending) {
      return c.json({ error: 'Add a second step to continue', code: 'second-step' }, 403);
    }
    return next();
  });

  // Sign-in and confirming links mailed to one address, however many places ask (the limit per IP
  // Better Auth keeps stays too). The window is as long as a sign-in link lives, so whoever is past
  // it was sent one that still works, unless it was used; each kind counts alone. What wasn't
  // accepted isn't counted. Past the cap the answer looks the same and nothing is sent. Sign-up isn't counted here: refusing one would leave an
  // earlier, unconfirmed sign-up by someone else in place of the address owner's.
  const linkMails = limits('link-mail', 3, MAGIC_LINK_MINUTES * 60_000);
  const sendLink = async (
    kind: 'sign-in' | 'confirm',
    email: string,
    send: () => Promise<Response>,
  ) => {
    const address = `${kind}:${email.trim().toLowerCase()}`;
    if (!(await linkMails.take(address))) return Response.json({ status: true });
    const res = await send();
    if (!res.ok) await linkMails.release(address);
    return res;
  };

  // Asking for a password link by mail works only when mail is configured; the link always opens
  // the management app, whatever the request names.
  // An address gets a few password links an hour, however many places ask (the limit per
  // IP Better Auth keeps stays too); past that the answer looks the same and sends nothing. A
  // stranger may ask for all of them, but each went to the address and works for a day. What
  // Better Auth refuses isn't counted.
  const resetMails = limits('password-mail', 3, 3600_000);
  app.post('/api/auth/request-password-reset', async (c) => {
    if (!mailer) return c.json({ error: 'Not found' }, 404);
    const { email } = await body(c, z.object({ email: z.email().max(254) }));
    const address = email.trim().toLowerCase();
    if (!(await resetMails.take(address))) {
      return c.json({
        status: true,
        message: 'If this email exists in our system, check your email for the reset link',
      });
    }
    const res = await forward(c, jsonRequest(c, '/api/auth/request-password-reset', { email }));
    if (!res.ok) await resetMails.release(address);
    return res;
  });

  app.post('/api/password-link', async (c) => {
    const { token } = await body(c, z.object({ token: z.string().max(200) }).strict());
    return c.json({ works: await passwordLinkWorks(auth, token) });
  });

  // Single-owner sign-in asks only for the password: there is one account, so its email is known.
  app.post('/api/owner/sign-in', async (c) => {
    if (mode !== 'single-owner') return c.json({ error: 'Not found' }, 404);
    const owner = soleUserEmail(db);
    // Accounts made before the mode was switched on: the password alone doesn't say whose it is.
    if (!owner) {
      return c.json(
        { error: 'This Daymark has more than one account.', code: 'email-needed' },
        409,
      );
    }
    const input = await body(c, OwnerSignInSchema);
    return forward(c, jsonRequest(c, '/api/auth/sign-in/email', { email: owner, ...input }));
  });

  // Sign-up is open to the very first account, then as the mode and the settings allow, and
  // only with mail: the address is confirmed before the account works (M35). The very first
  // account is the one exception, signed in at once: it sets the instance up.
  const forms = joinForms(secret);
  app.get('/api/join-form', async (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json({ token: await forms.issue(now()) });
  });
  app.post('/api/auth/sign-up/email', (c) =>
    oneAtATime(async () => {
      const state = signUpState(db, mode, !!mailer);
      if (state === 'closed') {
        return c.json({ error: 'Registration is closed', code: 'registration-closed' }, 403);
      }
      const input = await body(c, SignUpSchema);
      if (state !== 'setup') {
        // The bot guard (M35): a filled hidden field looks like it worked and does nothing.
        if (input.website) return c.json({ token: null, user: null });
        const check = await forms.check(input.form, now());
        if (check !== 'ok') {
          return c.json(
            check === 'too-fast'
              ? { error: 'That was quick. Check the form and send it again.', code: 'too-fast' }
              : { error: 'This form is old. Reload the page and try again.', code: 'form-stale' },
            400,
          );
        }
        // Said here, as Better Auth answers a refused sign-up like one that went through.
        if (!domainAllowed(input.email, getSettings(db).signUpDomains)) {
          return c.json(
            {
              error: 'This Daymark takes new people only from some email domains.',
              code: 'DOMAIN_NOT_ALLOWED',
            },
            403,
          );
        }
      }
      const { name, email, password } = input;
      // A sign-up for an address whose earlier sign-up was never confirmed starts over (M35):
      // the earlier password may not be this person's, and the mail only proves the address.
      if (state !== 'setup') forgetUnconfirmed(db, email);
      const res = await forward(
        c,
        jsonRequest(c, '/api/auth/sign-up/email', {
          name,
          email,
          password,
          callbackURL: `${SIGN_IN_PAGE}?confirmed=1`,
        }),
      );
      if (state === 'setup' && res.ok) return people.signIn(c, email, password);
      // Better Auth's answer differs in small ways for an address that has an account; this doesn't.
      return res.ok ? c.json({ token: null, user: null }) : res;
    }),
  );

  // Sign-in links (M35), with mail only. Where they lead is fixed here, whatever a request says.
  app.post('/api/auth/sign-in/magic-link', async (c) => {
    if (!mailer) return c.json({ error: 'Not found' }, 404);
    // Anything but the address is dropped: where the link leads is the server's to say.
    const { email } = await body(c, z.object({ email: z.email().max(254) }));
    const request = jsonRequest(c, '/api/auth/sign-in/magic-link', {
      email: email.trim().toLowerCase(),
      callbackURL: '/app',
      newUserCallbackURL: '/app/start',
      errorCallbackURL: SIGN_IN_PAGE,
    });
    return sendLink('sign-in', email, () => forward(c, request));
  });
  // A sign-in link whose account may not sign in yet (approval, or an address to confirm) ends on
  // the sign-in page with the reason, as a provider's callback does, not on a JSON answer.
  app.get('/api/auth/magic-link/verify', async (c) => {
    const res = await forward(c);
    if (res.status !== 403) return res;
    const answer = (await res
      .clone()
      .json()
      .catch(() => null)) as { code?: unknown } | null;
    const code = answer?.code;
    if (typeof code !== 'string' || !(Object.values(JOIN_ERRORS) as string[]).includes(code)) {
      return res;
    }
    return c.redirect(`${SIGN_IN_PAGE}?error=${encodeURIComponent(code)}`, 302);
  });
  // Another link to confirm an address, for someone who lost the first.
  app.post('/api/auth/send-verification-email', async (c) => {
    if (!mailer) return c.json({ error: 'Not found' }, 404);
    const { email } = await body(c, z.object({ email: z.email().max(254) }));
    const request = jsonRequest(c, '/api/auth/send-verification-email', {
      email: email.trim().toLowerCase(),
      callbackURL: `${SIGN_IN_PAGE}?confirmed=1`,
    });
    return sendLink('confirm', email, () => {
      renewUnconfirmed(db, email, now());
      return forward(c, request);
    });
  });

  // Google, Facebook and GitHub (M35): only those with keys, and always back to the app.
  const ProviderSchema = z.object({ provider: z.enum(PROVIDERS) }).strict();
  app.post('/api/auth/sign-in/social', async (c) => {
    const { provider } = await body(c, ProviderSchema);
    if (!providers[provider]) return c.json({ error: 'Not found' }, 404);
    return forward(
      c,
      jsonRequest(c, '/api/auth/sign-in/social', {
        provider,
        callbackURL: '/app',
        newUserCallbackURL: '/app/start',
        errorCallbackURL: SIGN_IN_PAGE,
        disableRedirect: true,
      }),
    );
  });
  app.post('/api/auth/link-social', async (c) => {
    const { provider } = await body(c, ProviderSchema);
    if (!providers[provider]) return c.json({ error: 'Not found' }, 404);
    return forward(
      c,
      jsonRequest(c, '/api/auth/link-social', {
        provider,
        callbackURL: `/app/account?linked=${provider}`,
        errorCallbackURL: '/app/account',
        disableRedirect: true,
      }),
    );
  });
  // Better Auth's admin endpoints stay closed: admins use /api/admin, which keeps an admin, cleans
  // up uploads and never impersonates anyone.
  app.all('/api/auth/admin/*', (c) => c.json({ error: 'Not found' }, 404));
  // Providers are unlinked through /api/account (M35), which keeps the password and a way in.
  app.all('/api/auth/unlink-account', (c) => c.json({ error: 'Not found' }, 404));
  app.on(['GET', 'POST'], '/api/auth/*', (c) => forward(c));

  // The Android app's side of signing in (M49): no session and no cookie, so before the API's.
  app.route('/api/app', appTokenApi({ db, body, now, hashToken }));

  // The library to someone with no account, for decks kept in the Android app (M53): only where
  // anyone may make an account and see it anyway. Elsewhere it stays with those let in.
  const openLibrary = (path: string): unknown[] | null => {
    if (path !== '/api/library' && path !== '/api/library/collections') return null;
    const { imageSources, signUpDomains } = getSettings(db);
    if (!imageSources.library || signUpDomains.length > 0) return null;
    if (signUpState(db, mode, !!mailer) !== 'open') return null;
    return path === '/api/library' ? listLibrary(db) : listCollections(db);
  };

  const api = new Hono<Env>();
  api.use('*', async (c, next) => {
    // A personal access token (M29) acts for its owner as an ordinary user, within its scope.
    const token = bearerToken(c);
    if (token !== null) {
      const found = await tokenUser(db, hashToken, token, new Date(now()));
      if (!found) return invalidToken(c);
      if (!tokenMayReach(found.scope, c.req.method, c.req.path)) {
        return c.json({ error: 'This token can’t do that', code: 'token-scope' }, 403);
      }
      c.set('user', found.user);
      return next();
    }
    const found = await signedIn(auth, db, c.req.raw);
    if (!found) {
      const library = c.req.method === 'GET' ? openLibrary(c.req.path) : null;
      return library ? c.json(library) : c.json({ error: 'Sign in first' }, 401);
    }
    // Someone who owes a second step (M31) reaches only what adding one needs.
    if (found.pending && !SECOND_STEP_OPEN.has(c.req.path)) {
      return c.json({ error: 'Add a second step to continue', code: 'second-step' }, 403);
    }
    c.set('user', found.user);
    c.set('pending', found.pending);
    await next();
  });
  // And per person or token, once known (M42).
  const personLimits = rateLimits(PERSON_RULES);
  api.use('*', async (c, next) => {
    const wait = personLimits(c.get('user').id, c.req.method, c.req.path, now());
    if (wait !== null) return tooMany(c, wait);
    await next();
  });

  api.get('/me', (c) => c.json({ ...c.get('user'), secondStepNeeded: !!c.get('pending') }));

  // Decks. A deck the asker isn't a member of is answered exactly like a missing one: 404. A
  // member whose role doesn't allow a change gets 403 (M23).
  const role = (c: Context<Env>, need: Parameters<typeof requireRole>[2]) =>
    requireRole(db, c, need);
  // A viewer (M23) gets covered moments (M25) as visitors do; owners and editors get them whole.
  const forMember = <D extends MemberDeck>(deck: D): D => deckForMember(deck, now());
  api.get('/decks', (c) => c.json(listDecks(db, c.get('user').id).map(forMember)));
  /** A start year after the moment's own year (M46), from any writer: the editor, a token, MCP. */
  const checkStartYear = (event: Parameters<typeof startYearProblem>[0]) => {
    const problem = startYearProblem(event);
    if (problem) throw new HTTPException(400, { message: problem });
  };
  api.post('/decks', async (c) => {
    const input = await body(c, DeckCreateSchema);
    for (const event of input.events ?? []) {
      checkStartYear(event);
      checkImageSources(db, c.get('user'), event.images);
      checkImageSources(db, c.get('user'), event.memory?.images);
    }
    await quotas.check(c.get('user'), { deck: true });
    return c.json(createDeck(db, c.get('user').id, input), 201);
  });
  // A year in review (M26): a new private deck from that year's memories.
  api.post('/decks/year-review', async (c) => {
    const { year } = await body(c, YearReviewSchema);
    await quotas.check(c.get('user'), { deck: true });
    const deck = makeYearInReview(db, c.get('user').id, year, now());
    if (!deck) {
      throw new HTTPException(404, { message: `No memories from ${String(year)} yet` });
    }
    return c.json(deck, 201);
  });
  api.put('/decks/order', async (c) => {
    const { ids } = await body(c, ReorderSchema);
    if (!reorderDecks(db, c.get('user').id, ids)) {
      throw new HTTPException(400, { message: 'List every one of your decks exactly once' });
    }
    return c.body(null, 204);
  });
  api.get('/decks/:deck', (c) => {
    const deck = getDeck(db, c.get('user').id, c.req.param('deck'));
    if (!deck) throw notFound();
    return c.json(forMember(deck));
  });
  api.patch('/decks/:deck', async (c) => {
    const input = await body(c, DeckPatchSchema);
    const { password, ...patch } = input;
    // Editors change the words and the look; who can open the deck is the owners' to decide.
    const sharing = SHARING_FIELDS.some((field) => input[field] !== undefined);
    role(c, sharing ? 'owner' : 'editor');
    const user = c.get('user').id;
    const current = getDeck(db, user, c.req.param('deck'));
    if (!current) throw notFound();
    const willHavePassword = password === undefined ? !!current.hasPassword : password !== null;
    if ((patch.access ?? current.access) === 'password' && !willHavePassword) {
      throw new HTTPException(400, { message: 'Set a password for visitors first' });
    }
    if (patch.archive && !current.archived && !canArchive(current, now())) {
      throw new HTTPException(400, {
        message: 'A deck can be archived once every one of its moments has arrived',
      });
    }
    // What an admin holds after reports (M38), the owners can't switch back.
    const held = heldChange(current, patch);
    if (held) return c.json({ error: held, code: 'held' }, 409);
    if (patch.discoverable === true) {
      // Found by anyone (M30): only while the instance allows it, for a deck anyone may open.
      if (!getSettings(db).discoverableDecks) {
        throw new HTTPException(400, {
          message:
            'This Daymark doesn’t let decks show in search results. An admin can turn on “Decks in search results” in Settings.',
        });
      }
      const next = {
        enabled: patch.enabled ?? current.enabled,
        access: patch.access ?? current.access,
      };
      if (!canBeDiscoverable(next)) {
        throw new HTTPException(400, {
          message: 'Only an enabled deck shared by link, without a password, can be discoverable',
        });
      }
    }
    // A guest book opens only while the instance allows them (M32); switching off always works.
    if (patch.guestBook?.on && !getSettings(db).guestBooks) {
      throw new HTTPException(400, { message: 'This Daymark doesn’t allow guest books' });
    }
    if (patch.guestPhotos?.on && !getSettings(db).guestPhotos) {
      throw new HTTPException(400, { message: 'This Daymark doesn’t allow photos from guests' });
    }
    // The deck's own photographs (M44) come from the same places as a moment's.
    checkImageSources(db, c.get('user'), patch.images, current.id);
    const update: DeckUpdate = { ...patch };
    if (password !== undefined) {
      update.passwordHash = password === null ? null : await hashPassword(password);
    }
    const deck = updateDeck(db, user, current.id, update);
    if (!deck) throw notFound();
    // Visitors' reminders end when the deck stops being shared by link or is archived (docs/brief.md).
    if (!deck.enabled || deck.access !== 'link' || deck.archived) forgetVisitors(db, deck.id);
    return c.json(deck);
  });
  api.delete('/decks/:deck', async (c) => {
    role(c, 'owner');
    // Photos from guests (M33) go with the deck: their files are gone once their rows are.
    const guestFiles = guestPhotoKeys(db, { deckId: c.req.param('deck') });
    if (!deleteDeck(db, c.get('user').id, c.req.param('deck'))) throw notFound();
    await removeFiles(db, store, guestFiles);
    return c.body(null, 204);
  });
  api.post('/decks/:deck/duplicate', async (c) => {
    role(c, 'editor');
    await quotas.check(c.get('user'), { deck: true });
    const copy = duplicateDeck(db, c.get('user').id, c.req.param('deck'));
    if (!copy) throw notFound();
    return c.json(copy, 201);
  });

  // View counts (M22): the last 30 days' totals per deck, and one deck's days for its chart.
  api.get('/views', (c) => {
    const days = viewDays(now());
    const from = days[0] ?? '';
    const to = days.at(-1) ?? '';
    return c.json({ from, to, decks: viewTotals(db, c.get('user').id, from, to) });
  });
  api.get('/decks/:deck/views', (c) => {
    role(c, 'editor');
    const days = deckViewDays(db, c.get('user').id, c.req.param('deck'), viewDays(now()));
    if (!days) throw notFound();
    return c.json({ days });
  });

  // Events, always through their deck.
  api.post('/decks/:deck/events', async (c) => {
    const input = await body(c, EventCreateSchema);
    role(c, 'editor');
    checkStartYear(input);
    checkImageSources(db, c.get('user'), input.images, c.req.param('deck'));
    checkImageSources(db, c.get('user'), input.memory?.images, c.req.param('deck'));
    const event = createEvent(db, c.get('user').id, c.req.param('deck'), input);
    if (!event) throw notFound();
    return c.json(event, 201);
  });
  api.put('/decks/:deck/events/order', async (c) => {
    const { ids } = await body(c, ReorderSchema);
    const user = c.get('user').id;
    const deckId = c.req.param('deck');
    role(c, 'editor');
    if (!reorderEvents(db, user, deckId, ids)) {
      throw new HTTPException(400, { message: 'List every event of the deck exactly once' });
    }
    return c.body(null, 204);
  });
  api.patch('/decks/:deck/events/:event', async (c) => {
    const patch = await body(c, EventPatchSchema);
    role(c, 'editor');
    if (patch.repeat !== undefined || patch.localDateTime !== undefined) {
      const current = getDeck(db, c.get('user').id, c.req.param('deck'))?.events.find(
        (e) => e.id === c.req.param('event'),
      );
      if (current) {
        checkStartYear({
          localDateTime: patch.localDateTime ?? current.localDateTime,
          repeat: patch.repeat === undefined ? current.repeat : patch.repeat,
        });
      }
    }
    checkImageSources(db, c.get('user'), patch.images, c.req.param('deck'));
    checkImageSources(db, c.get('user'), patch.memory?.images, c.req.param('deck'));
    const event = updateEvent(
      db,
      c.get('user').id,
      c.req.param('deck'),
      c.req.param('event'),
      patch,
    );
    if (!event) throw notFound();
    return c.json(event);
  });
  api.delete('/decks/:deck/events/:event', async (c) => {
    role(c, 'editor');
    const guestFiles = guestPhotoKeys(db, { eventId: c.req.param('event') });
    if (!deleteEvent(db, c.get('user').id, c.req.param('deck'), c.req.param('event'))) {
      throw notFound();
    }
    await removeFiles(db, store, guestFiles);
    return c.body(null, 204);
  });
  api.post('/decks/:deck/events/:event/duplicate', (c) => {
    role(c, 'editor');
    const copy = duplicateEvent(db, c.get('user').id, c.req.param('deck'), c.req.param('event'));
    if (!copy) throw notFound();
    return c.json(copy, 201);
  });

  // Instance settings: everyone signed in reads them (the editor needs the image sources); only
  // admins change them.
  api.get('/settings', (c) => c.json(getSettings(db)));
  api.patch('/settings', async (c) => {
    if (c.get('user').role !== 'admin') throw new HTTPException(403, { message: 'Admins only' });
    const patch = await body(c, SettingsPatchSchema);
    // Joining on one's own needs a confirmed address, so mail (M35).
    if (patch.registration && patch.registration !== 'closed' && !mailer) {
      return c.json(
        { error: 'Open sign-up needs mail. Set up SMTP first.', code: 'needs-mail' },
        400,
      );
    }
    // Asking for a second step never signs anyone out: open sessions keep working (M31).
    if (patch.secondStep && patch.secondStep !== getSettings(db).secondStep) {
      keepOpenSessions(db, new Date(now()));
    }
    // Selling the unlock starts (M52): whoever already invited editors keeps doing so for free.
    const selling = patch.unlock?.on === true && !getSettings(db).unlock.on;
    const next = updateSettings(db, patch);
    if (selling) keepInviters(db, new Date(now()));
    return c.json(next);
  });

  // The update notice: admins only, like the rest of /api/admin.
  api.get('/admin/update', async (c) => {
    if (c.get('user').role !== 'admin') throw notFound();
    const enabled = getSettings(db).updateCheck;
    return c.json(
      updateStatus
        ? await updateStatus(enabled)
        : { enabled, current: null, latest: null, newer: false, checkedAt: null, url: null },
    );
  });

  const images = imageSaver(store, prepareImage, prepareVideo);
  api.route('/', imageApi(db, store, images.save, images.video, quotas));
  api.route('/', transferApi(db, store, images.bulk, quotas));
  api.route('/', printApi({ db, baseUrl, now, store, faces, cutPhoto }));
  api.route(
    '/',
    reportApi({
      db,
      body,
      now,
      // Past the gate as the deck page is: a member, or the deck's unlock cookie (M46).
      passes: (c) => (deck) => {
        if (deck.access !== 'password' || deckRole(db, c.get('user').id, deck.id) !== null) {
          return true;
        }
        const hash = findDeckByRef(db, deck.id)?.passwordHash;
        return !!hash && unlocked(c, deck.id, hash);
      },
    }),
  );
  api.route('/', usageApi(db, quotas));
  api.route('/', unlockApi({ db, body, play }));
  api.route(
    '/admin',
    backupApi({
      backups: backupsGiven ?? backups(null),
      body,
      joinedAt: (id) =>
        listUsers(db)
          .find((u) => u.id === id)
          ?.createdAt.getTime() ?? null,
    }),
  );
  api.route('/admin', moderationApi({ db, auth, baseUrl, mailer, body, now }));
  api.route('/', accountApi(people));
  api.route('/', tokenApi({ db, body, now, hashToken }));
  api.route('/', appAuthorizeApi({ db, body, now, hashToken }));
  api.route('/', memberApi({ db, baseUrl, mode, now, body, hashToken, limits, mailer }));
  api.route('/', webhookApi({ db, baseUrl, now, fetcher: webhookFetcher, box, body }));
  // A calendar link is read like a webhook is called: never to a local network (M39).
  const checkNewDeck = (user: User) => quotas.check(user, { deck: true });
  api.route('/', importApi({ db, body, fetcher: webhookFetcher, now, checkNewDeck }));
  if (vapid) {
    api.route('/', memberReminderApi({ db, baseUrl, now, mailer, vapid, secret, box, body }));
  }
  api.route('/', photoApi({ keys: photoKeys, fetcher }));
  api.route('/', guestBook.api);
  api.route(
    '/',
    guestPhotoApi({ db, now, access: guestBookAccess, save: images.save, store, quotas }),
  );
  api.route('/admin', adminApi(people));
  app.route('/api', api);
  return app;
}

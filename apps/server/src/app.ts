import {
  DeckCreateSchema,
  DeckPatchSchema,
  EventCreateSchema,
  EventPatchSchema,
  ReorderSchema,
  SettingsPatchSchema,
} from '@daymark/core';
import {
  ConflictError,
  createDeck,
  createEvent,
  deleteDeck,
  deleteEvent,
  duplicateDeck,
  duplicateEvent,
  findDeckByRef,
  getDeck,
  getSettings,
  listDecks,
  ping,
  soleUserEmail,
  reorderDecks,
  reorderEvents,
  updateDeck,
  updateEvent,
  updateSettings,
  type Db,
  type User,
} from '@daymark/db';
import { presentDeck } from '@daymark/core';
import { MAX_UPLOAD_BYTES, type ObjectStore } from '@daymark/storage';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';

import {
  ADMIN_ENDPOINTS,
  lastAdminProblem,
  serially,
  sessionUser,
  signUpState,
  type Auth,
} from './auth';
import type { Mode } from './config';
import { checkImageSources, imageApi, mediaRoute } from './media';
import { DEFAULT_ASSETS, PAGE_CSP, deckPage, missingPage, type PageAssets } from './pages';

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
  /** Where images are kept; without one, uploads answer 503 and `/media` 404. */
  store?: ObjectStore | null;
};

type Env = { Variables: { user: User } };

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
}: AppOptions): Hono<Env> {
  const app = new Hono<Env>();

  app.use('*', secureHeaders());
  // JSON bodies stay small; only image uploads may be large.
  const smallBody = bodyLimit({ maxSize: 1024 * 1024 });
  const uploadBody = bodyLimit({ maxSize: MAX_UPLOAD_BYTES + 64 * 1024 });
  app.use('/api/*', (c, next) =>
    c.req.method === 'POST' && /^\/api\/(images|library)$/.test(c.req.path)
      ? uploadBody(c, next)
      : smallBody(c, next),
  );
  // Sessions are cookies, so a change must come from Daymark's own pages, not another site.
  app.use('/api/*', async (c, next) => {
    if (UNSAFE.has(c.req.method)) {
      const origin = c.req.header('origin');
      const site = c.req.header('sec-fetch-site');
      if ((origin && origin !== baseUrl.origin) || site === 'cross-site') {
        return c.json({ error: 'Cross-site request refused' }, 403);
      }
    }
    await next();
  });

  app.onError((error, c) => {
    if (error instanceof HTTPException) {
      return error.res ?? c.json({ error: error.message }, error.status);
    }
    if (error instanceof ConflictError)
      return c.json({ error: error.message, code: error.code }, 409);
    console.error(error);
    return c.json({ error: 'Something went wrong' }, 500);
  });
  app.notFound((c) => c.json({ error: 'Not found' }, 404));

  if (staticFiles) {
    app.use('/assets/*', staticFiles);
    app.use('/fonts/*', staticFiles);
    app.use('/app/assets/*', staticFiles);
  }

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
  // Until the landing page (M9), the front door is the management app.
  app.get('/', (c) => c.redirect('/app', 302));

  // A public deck. The owner always sees it; visitors only while it is enabled and shared by link.
  // Password-protected decks wait for M7's gate. Anything else looks exactly like a missing deck.
  app.get('/d/:ref', async (c) => {
    c.header('Cache-Control', 'private, no-cache');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('Content-Security-Policy', PAGE_CSP);
    const found = findDeckByRef(db, c.req.param('ref'));
    const user = found ? await sessionUser(auth, c.req.raw) : null;
    const isOwner = !!found && user?.id === found.ownerId;
    const { deck } = found ?? {};
    if (!deck || (!isOwner && (!deck.enabled || deck.access !== 'link'))) {
      return c.html(missingPage(assets), 404);
    }
    let notice: string | null = null;
    if (isOwner && !deck.enabled) notice = 'Only you can see this deck: it is disabled.';
    else if (isOwner && deck.access === 'private')
      notice = 'Only you can see this deck: it is private.';
    else if (isOwner && deck.access === 'password') {
      notice = 'Only you can see this deck until password sharing arrives.';
    }
    const t = now();
    const page = deckPage({
      deck: presentDeck(deck, getSettings(db), t),
      now: t,
      url: new URL(c.req.path, baseUrl),
      assets,
      notice,
    });
    return c.html(page);
  });

  app.get('/media/*', mediaRoute(store));

  app.get('/api/health', (c) => {
    ping(db);
    return c.json({ status: 'ok' });
  });

  /** What the sign-in screen needs to know: the mode, and who may sign up. */
  app.get('/api/instance', (c) => c.json({ mode, signUp: signUpState(db, mode) }));

  const oneAtATime = serially();
  const forward = (c: Context, request: Request = c.req.raw) => {
    const ip = clientIp?.(c);
    if (!ip) return auth.handler(request);
    // Better Auth reads X-Forwarded-For; without a proxy, a caller could otherwise pick its own.
    const headers = new Headers(request.headers);
    headers.set('x-forwarded-for', ip);
    return auth.handler(new Request(request, { headers }));
  };

  // Single-owner sign-in asks only for the password: there is one account, so its email is known.
  app.post('/api/owner/sign-in', async (c) => {
    const owner = mode === 'single-owner' ? soleUserEmail(db) : null;
    if (!owner) return c.json({ error: 'Not found' }, 404);
    const input = await body(c, OwnerSignInSchema);
    const headers = new Headers(c.req.raw.headers);
    headers.set('content-type', 'application/json');
    headers.delete('content-length');
    const request = new Request(new URL('/api/auth/sign-in/email', c.req.url), {
      method: 'POST',
      headers,
      body: JSON.stringify({ email: owner, ...input }),
    });
    return forward(c, request);
  });

  // Sign-up is open to the very first account, then as the mode and the settings allow.
  app.post('/api/auth/sign-up/email', (c) =>
    oneAtATime(async () => {
      if (signUpState(db, mode) === 'closed') {
        return c.json({ error: 'Registration is closed', code: 'registration-closed' }, 403);
      }
      return forward(c);
    }),
  );
  app.on(['GET', 'POST'], '/api/auth/admin/:endpoint', async (c) => {
    const endpoint = c.req.param('endpoint');
    if (!ADMIN_ENDPOINTS.has(endpoint)) return c.json({ error: 'Not found' }, 404);
    if (c.req.method === 'POST') {
      const body: unknown = await c.req.raw
        .clone()
        .json()
        .catch(() => null);
      const problem = lastAdminProblem(db, endpoint, body);
      if (problem) return c.json({ error: problem, code: 'last-admin' }, 409);
    }
    return endpoint === 'create-user' ? oneAtATime(() => forward(c)) : forward(c);
  });
  app.on(['GET', 'POST'], '/api/auth/*', (c) => forward(c));

  const api = new Hono<Env>();
  api.use('*', async (c, next) => {
    const user = await sessionUser(auth, c.req.raw);
    if (!user) return c.json({ error: 'Sign in first' }, 401);
    c.set('user', user);
    await next();
  });

  api.get('/me', (c) => c.json(c.get('user')));

  // Decks. Another owner's deck is answered exactly like a missing one: 404.
  api.get('/decks', (c) => c.json(listDecks(db, c.get('user').id)));
  api.post('/decks', async (c) => {
    const input = await body(c, DeckCreateSchema);
    return c.json(createDeck(db, c.get('user').id, input), 201);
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
    return c.json(deck);
  });
  api.patch('/decks/:deck', async (c) => {
    const patch = await body(c, DeckPatchSchema);
    const deck = updateDeck(db, c.get('user').id, c.req.param('deck'), patch);
    if (!deck) throw notFound();
    return c.json(deck);
  });
  api.delete('/decks/:deck', (c) => {
    if (!deleteDeck(db, c.get('user').id, c.req.param('deck'))) throw notFound();
    return c.body(null, 204);
  });
  api.post('/decks/:deck/duplicate', (c) => {
    const copy = duplicateDeck(db, c.get('user').id, c.req.param('deck'));
    if (!copy) throw notFound();
    return c.json(copy, 201);
  });

  // Events, always through their deck.
  api.post('/decks/:deck/events', async (c) => {
    const input = await body(c, EventCreateSchema);
    checkImageSources(db, c.get('user'), input.images);
    const event = createEvent(db, c.get('user').id, c.req.param('deck'), input);
    if (!event) throw notFound();
    return c.json(event, 201);
  });
  api.put('/decks/:deck/events/order', async (c) => {
    const { ids } = await body(c, ReorderSchema);
    const user = c.get('user').id;
    const deckId = c.req.param('deck');
    if (!getDeck(db, user, deckId)) throw notFound();
    if (!reorderEvents(db, user, deckId, ids)) {
      throw new HTTPException(400, { message: 'List every event of the deck exactly once' });
    }
    return c.body(null, 204);
  });
  api.patch('/decks/:deck/events/:event', async (c) => {
    const patch = await body(c, EventPatchSchema);
    checkImageSources(db, c.get('user'), patch.images);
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
  api.delete('/decks/:deck/events/:event', (c) => {
    if (!deleteEvent(db, c.get('user').id, c.req.param('deck'), c.req.param('event'))) {
      throw notFound();
    }
    return c.body(null, 204);
  });
  api.post('/decks/:deck/events/:event/duplicate', (c) => {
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
    return c.json(updateSettings(db, patch));
  });

  api.route('/', imageApi(db, store));
  app.route('/api', api);
  return app;
}

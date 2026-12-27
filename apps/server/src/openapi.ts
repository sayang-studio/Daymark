// The API described (M29): an OpenAPI 3.1 document built from the zod schemas in
// `@daymark/core` that the routes validate with, served at `/api/openapi.json`, and a readable
// page of the same at `/api/docs`. Versioning: docs/brief.md (“API versions”).

import {
  CollectionCreateSchema,
  CollectionPatchSchema,
  DeckCreateSchema,
  DeckPatchSchema,
  DeckSchema,
  EventCreateSchema,
  EventPatchSchema,
  EventSchema,
  InstanceSettingsSchema,
  LibraryDeleteSchema,
  LibraryMoveSchema,
  LibraryPatchSchema,
  ReorderSchema,
  ReportActionSchema,
  GreetingCreateSchema,
  GuestPostDecisionSchema,
  ReactionSchema,
  ReportCreateSchema,
  SettingsPatchSchema,
  AppAuthorizeSchema,
  AppTokenSchema,
  TokenCreateSchema,
  WebhookPutSchema,
} from '@daymark/core';
import { esc } from '@daymark/presentation';
import { z } from 'zod';

import type { PageAssets } from './pages';
import { siteFooter, siteHead, siteHeader } from './site';

/** The version of the integration API under `/api/v1`; see docs/brief.md. */
export const API_VERSION = '1';

type Json = Record<string, unknown>;

/** A zod schema as JSON Schema 2020-12 (OpenAPI 3.1's own), as a request is written. */
const schema = (s: z.ZodType): Json => {
  const { $schema, ...rest } = z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' });
  void $schema;
  return rest;
};

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (name: string, description = 'OK') => ({
  description,
  content: { 'application/json': { schema: ref(name) } },
});

const MOMENT_TIME = {
  type: 'object',
  required: [
    'id',
    'deck',
    'headline',
    'eyebrow',
    'at',
    'localDateTime',
    'timeZone',
    'url',
    'days',
    'seconds',
    'countdown',
    'words',
    'covered',
  ],
  properties: {
    id: { type: 'string' },
    deck: ref('DeckRef'),
    headline: { type: 'string' },
    eyebrow: { type: 'string' },
    at: { type: 'string', format: 'date-time', description: 'The moment, in UTC.' },
    localDateTime: {
      type: 'string',
      description: 'The moment on its own clock, `YYYY-MM-DDTHH:mm`.',
    },
    timeZone: { type: 'string', description: 'The moment’s IANA time zone.' },
    url: { type: 'string', format: 'uri' },
    days: {
      type: 'integer',
      description: 'Calendar days until its day, in its zone; 0 on the day.',
    },
    seconds: { type: 'integer', description: 'Seconds until it.' },
    countdown: {
      type: 'object',
      properties: {
        days: { type: 'integer' },
        hours: { type: 'integer' },
        minutes: { type: 'integer' },
        seconds: { type: 'integer' },
      },
    },
    words: { type: 'string', examples: ['In 42 days', 'Tomorrow', 'Today'] },
    covered: {
      type: 'boolean',
      description:
        'Still a surprise: the headline is “A surprise”, the eyebrow is empty and the time is when it is revealed.',
    },
  },
};

/** What the docs page lists, in order: method, path, what it does, and who may call it. */
type Route = {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  summary: string;
  tag: string;
  /** `public`: a deck shared by link needs nothing; `read`/`write`: a token's scope; `session`: the management app only. */
  access: 'public' | 'read' | 'write' | 'session';
  body?: string;
  ok?: Json;
  query?: { name: string; description: string; required?: boolean; schema?: Json }[];
};

const deckParam = { name: 'deck', in: 'path', required: true, schema: { type: 'string' } };
const eventParam = { name: 'event', in: 'path', required: true, schema: { type: 'string' } };
const noContent = { description: 'Done' };
const FOCUS = {
  type: 'object',
  properties: { x: { type: 'number' }, y: { type: 'number' } },
  description: 'Where the picture should stay in view when cropped, 0 to 1.',
};

const ROUTES: Route[] = [
  {
    method: 'get',
    path: '/api/v1/next',
    tag: 'v1',
    access: 'public',
    summary:
      'What is next in a deck and how long until it. Without `deck`, the next moment across all your decks (needs a token or session).',
    query: [{ name: 'deck', description: 'A deck’s id or short link.' }],
    ok: json('NextAnswer'),
  },
  {
    method: 'get',
    path: '/api/v1/next.txt',
    tag: 'v1',
    access: 'public',
    summary:
      'The same as plain text, one line each: the moment, how long until it, its date, the deck.',
    query: [{ name: 'deck', description: 'A deck’s id or short link.' }],
    ok: { description: 'OK', content: { 'text/plain': { schema: { type: 'string' } } } },
  },
  {
    method: 'get',
    path: '/api/v1/next.png',
    tag: 'v1',
    access: 'public',
    summary:
      'The same as a greyscale picture for e-ink frames: black on white, 800 × 480 unless asked.',
    query: [
      { name: 'deck', description: 'A deck’s id or short link.' },
      {
        name: 'width',
        description: '100 to 2000 pixels.',
        schema: { type: 'integer', default: 800 },
      },
      {
        name: 'height',
        description: '100 to 2000 pixels.',
        schema: { type: 'integer', default: 480 },
      },
    ],
    ok: { description: 'OK', content: { 'image/png': {} } },
  },
  {
    method: 'get',
    path: '/api/me',
    tag: 'Account',
    access: 'read',
    summary: 'Who the token or session acts for.',
    ok: json('Me'),
  },
  {
    method: 'get',
    path: '/api/decks',
    tag: 'Decks',
    access: 'read',
    summary: 'Your decks, in your order, with their moments.',
    ok: {
      description: 'OK',
      content: { 'application/json': { schema: { type: 'array', items: ref('Deck') } } },
    },
  },
  {
    method: 'post',
    path: '/api/decks',
    tag: 'Decks',
    access: 'write',
    summary: 'Make a deck, with its moments if you send them.',
    body: 'DeckCreate',
    ok: json('Deck', 'Made'),
  },
  {
    method: 'put',
    path: '/api/decks/order',
    tag: 'Decks',
    access: 'write',
    summary: 'Put your decks in a new order: every id exactly once.',
    body: 'Reorder',
    ok: noContent,
  },
  {
    method: 'get',
    path: '/api/decks/{deck}',
    tag: 'Decks',
    access: 'read',
    summary: 'One of your decks.',
    ok: json('Deck'),
  },
  {
    method: 'patch',
    path: '/api/decks/{deck}',
    tag: 'Decks',
    access: 'write',
    summary:
      'Change a deck: only the fields sent; `null` clears one. With `version`, a deck changed since answers 409 `stale` with the newer one.',
    body: 'DeckPatch',
    ok: json('Deck'),
  },
  {
    method: 'delete',
    path: '/api/decks/{deck}',
    tag: 'Decks',
    access: 'write',
    summary: 'Delete a deck and its moments.',
    ok: noContent,
  },
  {
    method: 'post',
    path: '/api/decks/{deck}/duplicate',
    tag: 'Decks',
    access: 'write',
    summary: 'Copy a deck, without its short link; its guest book and guests’ photos start off.',
    ok: json('Deck', 'Made'),
  },
  {
    method: 'get',
    path: '/api/decks/{deck}/export',
    tag: 'Decks',
    access: 'read',
    summary: 'The deck as an export file (a zip).',
    ok: { description: 'OK', content: { 'application/zip': {} } },
  },
  {
    method: 'post',
    path: '/api/decks/import',
    tag: 'Decks',
    access: 'write',
    summary: 'Add a deck from an export file, sent as `application/zip`.',
    ok: json('Deck', 'Made'),
  },
  {
    method: 'get',
    path: '/api/views',
    tag: 'Decks',
    access: 'read',
    summary: 'Visits to each of your decks over the last 30 days.',
  },
  {
    method: 'get',
    path: '/api/decks/{deck}/views',
    tag: 'Decks',
    access: 'read',
    summary: 'A deck’s visits, day by day, over the last 30 days.',
  },
  {
    method: 'post',
    path: '/api/decks/{deck}/events',
    tag: 'Moments',
    access: 'write',
    summary: 'Add a moment to a deck.',
    body: 'EventCreate',
    ok: json('Event', 'Made'),
  },
  {
    method: 'put',
    path: '/api/decks/{deck}/events/order',
    tag: 'Moments',
    access: 'write',
    summary: 'Put a deck’s moments in a new order.',
    body: 'Reorder',
    ok: noContent,
  },
  {
    method: 'patch',
    path: '/api/decks/{deck}/events/{event}',
    tag: 'Moments',
    access: 'write',
    summary: 'Change a moment.',
    body: 'EventPatch',
    ok: json('Event'),
  },
  {
    method: 'delete',
    path: '/api/decks/{deck}/events/{event}',
    tag: 'Moments',
    access: 'write',
    summary: 'Delete a moment.',
    ok: noContent,
  },
  {
    method: 'post',
    path: '/api/decks/{deck}/events/{event}/duplicate',
    tag: 'Moments',
    access: 'write',
    summary: 'Copy a moment.',
    ok: json('Event', 'Made'),
  },
  {
    method: 'post',
    path: '/api/images',
    tag: 'Images',
    access: 'write',
    summary:
      'Upload a photograph (`multipart/form-data`, field `file`); answers the source to put on a moment.',
  },
  {
    method: 'post',
    path: '/api/videos',
    tag: 'Images',
    access: 'write',
    summary:
      'Upload a video of up to 20 seconds as a moving background (`multipart/form-data`: `file`, and for a Live Photo its `still`; `kind` `loop` or `live`). Answers the source and its `video`, to put on a moment together. 503 when the server can’t prepare videos.',
  },
  {
    method: 'get',
    path: '/api/library',
    tag: 'Image library',
    access: 'read',
    summary:
      'Every image in the library every owner may pick from, by collection and in order. Put one on a moment as `{ "kind": "library", "key": … }`. Where anyone may make an account, it answers without one too.',
    ok: {
      description: 'OK',
      content: { 'application/json': { schema: { type: 'array', items: ref('LibraryImage') } } },
    },
  },
  {
    method: 'get',
    path: '/api/library/collections',
    tag: 'Image library',
    access: 'read',
    summary:
      'The library’s collections in order, each with its count and cover. Open to the same people as the images.',
    ok: {
      description: 'OK',
      content: {
        'application/json': { schema: { type: 'array', items: ref('LibraryCollection') } },
      },
    },
  },
  {
    method: 'post',
    path: '/api/library/collections',
    tag: 'Image library',
    access: 'session',
    summary: 'Admins: make a collection at the end of the library; 409 when the name is taken.',
    body: 'CollectionCreate',
    ok: json('LibraryCollection', 'Made'),
  },
  {
    method: 'put',
    path: '/api/library/collections/order',
    tag: 'Image library',
    access: 'session',
    summary: 'Admins: put the collections in a new order (every id once).',
    body: 'Reorder',
    ok: noContent,
  },
  {
    method: 'patch',
    path: '/api/library/collections/{id}',
    tag: 'Image library',
    access: 'session',
    summary:
      'Admins: rename a collection (its images go along), describe it, or choose its cover from its own images (`null`: the first).',
    body: 'CollectionPatch',
    ok: json('LibraryCollection'),
  },
  {
    method: 'put',
    path: '/api/library/collections/{id}/order',
    tag: 'Image library',
    access: 'session',
    summary: 'Admins: put a collection’s images in a new order (every id once).',
    body: 'Reorder',
    ok: noContent,
  },
  {
    method: 'delete',
    path: '/api/library/collections/{id}',
    tag: 'Image library',
    access: 'session',
    summary:
      'Admins: delete a collection. One holding images needs `moveTo`, the collection they move to first; without it, 409.',
    query: [{ name: 'moveTo', description: 'Where its images go.' }],
    ok: noContent,
  },
  {
    method: 'post',
    path: '/api/library',
    tag: 'Image library',
    access: 'session',
    summary:
      'Admins: add an image (`multipart/form-data`: `file`, `collectionId` or a `collection` name, made when missing, and `alt`).',
    ok: json('LibraryImage', 'Added'),
  },
  {
    method: 'patch',
    path: '/api/library/{id}',
    tag: 'Image library',
    access: 'session',
    summary:
      'Admins: change an image’s description or focus, or move it to the end of another collection.',
    body: 'LibraryPatch',
    ok: json('LibraryImage'),
  },
  {
    method: 'post',
    path: '/api/library/move',
    tag: 'Image library',
    access: 'session',
    summary: 'Admins: move several images to the end of a collection, in the order given.',
    body: 'LibraryMove',
    ok: noContent,
  },
  {
    method: 'post',
    path: '/api/library/delete',
    tag: 'Image library',
    access: 'session',
    summary:
      'Admins: delete several images; moments that used them fall back to their other images.',
    body: 'LibraryDelete',
  },
  {
    method: 'delete',
    path: '/api/library/{id}',
    tag: 'Image library',
    access: 'session',
    summary: 'Admins: delete one image.',
    ok: noContent,
  },
  {
    method: 'get',
    path: '/api/photos/search',
    tag: 'Images',
    access: 'read',
    summary:
      'Search Unsplash or Pexels, when this server has a key for it. Add a result as a `url` image with its `credit`.',
    query: [
      { name: 'provider', description: '`unsplash` or `pexels`.', required: true },
      { name: 'q', description: 'What to search for.', required: true },
      { name: 'page', description: 'From 1.', schema: { type: 'integer', default: 1 } },
    ],
  },
  {
    method: 'get',
    path: '/api/settings',
    tag: 'Account',
    access: 'read',
    summary: 'This server’s settings, such as which image sources are on.',
    ok: json('InstanceSettings'),
  },
  {
    method: 'get',
    path: '/api/tokens',
    tag: 'Tokens and webhooks',
    access: 'session',
    summary: 'Your personal access tokens (never the tokens themselves).',
  },
  {
    method: 'post',
    path: '/api/tokens',
    tag: 'Tokens and webhooks',
    access: 'session',
    summary: 'Make a token; the answer holds it once, as `secret`.',
    body: 'TokenCreate',
  },
  {
    method: 'delete',
    path: '/api/tokens/{id}',
    tag: 'Tokens and webhooks',
    access: 'session',
    summary: 'Revoke a token.',
    ok: noContent,
  },
  {
    method: 'post',
    path: '/api/app/authorize',
    tag: 'Android app',
    access: 'session',
    summary:
      'A one-time code for the Android app, for the person signed in; it works for five minutes.',
    body: 'AppAuthorize',
  },
  {
    method: 'post',
    path: '/api/app/token',
    tag: 'Android app',
    access: 'public',
    summary: 'Swap the code and its PKCE verifier for the app’s own token. A code works once.',
    body: 'AppToken',
  },
  {
    method: 'delete',
    path: '/api/app/session',
    tag: 'Android app',
    access: 'write',
    summary: 'Sign the app out: its token stops working.',
    ok: noContent,
  },
  {
    method: 'get',
    path: '/api/decks/{deck}/webhook',
    tag: 'Tokens and webhooks',
    access: 'session',
    summary: 'A deck’s webhook and its secret, or `null`.',
  },
  {
    method: 'put',
    path: '/api/decks/{deck}/webhook',
    tag: 'Tokens and webhooks',
    access: 'session',
    summary: 'Set where a deck’s webhook posts.',
    body: 'WebhookPut',
  },
  {
    method: 'delete',
    path: '/api/decks/{deck}/webhook',
    tag: 'Tokens and webhooks',
    access: 'session',
    summary: 'Remove a deck’s webhook.',
    ok: noContent,
  },
  {
    method: 'post',
    path: '/api/decks/{deck}/webhook/secret',
    tag: 'Tokens and webhooks',
    access: 'session',
    summary: 'Give a deck’s webhook a new secret.',
  },
  {
    method: 'post',
    path: '/api/decks/{deck}/webhook/test',
    tag: 'Tokens and webhooks',
    access: 'session',
    summary: 'Send a `ping` to the webhook now.',
  },
  {
    method: 'get',
    path: '/api/health',
    tag: 'Server',
    access: 'public',
    summary: 'For uptime monitors: `ok`, `degraded` or `error` (503).',
  },
  {
    method: 'post',
    path: '/api/reports',
    tag: 'Reports',
    access: 'session',
    summary:
      'Report a deck visitors can open (M38), or an approved greeting in its guest book (M32, `kind: greeting` with the greeting’s id), signed in, once per person: 409 `reported` the second time, 409 `member` for its own members. Its owners never learn who reported it.',
    body: 'ReportCreate',
    ok: { description: 'Reported' },
  },
  {
    method: 'get',
    path: '/api/account/usage',
    tag: 'Reports',
    access: 'session',
    summary:
      'What you keep here (storage in bytes, photographs, videos, decks you made) and the instance’s quotas; an admin has none.',
  },
  {
    method: 'get',
    path: '/api/decks/{deck}/guestbook',
    tag: 'Decks',
    access: 'read',
    summary:
      'The guest book’s queue (M32), for the deck’s owners and editors: every greeting with its status and writer, newest first, and each moment’s reaction counts.',
  },
  {
    method: 'patch',
    path: '/api/decks/{deck}/guestbook/{id}',
    tag: 'Decks',
    access: 'write',
    summary:
      'Approve or hide a greeting (M32): `{ "status": "approved" }` or `"hidden"`. Approving a photo from a guest (M33) adds it to the moment’s photographs, or its memory’s album once the day is over (409 `full` when there is no room); a photo is never hidden, only deleted.',
    body: 'GuestPostDecision',
  },
  {
    method: 'delete',
    path: '/api/decks/{deck}/guestbook/{id}',
    tag: 'Decks',
    access: 'write',
    summary:
      'Delete a greeting (M32), or reject a photo from a guest (M33): it leaves the moment and its files are deleted.',
    ok: noContent,
  },
  {
    method: 'post',
    path: '/api/guestbook/{ref}/{moment}/greetings',
    tag: 'Decks',
    access: 'session',
    summary:
      'Leave a greeting on a moment of a deck whose guest book is open (M32), signed in: it waits for an owner unless the deck shows greetings at once. 429 beyond 10 in ten minutes or 10 waiting, 409 `full` at 500 on a moment.',
    body: 'GreetingCreate',
  },
  {
    method: 'get',
    path: '/api/guest-photos/{ref}/{moment}',
    tag: 'Decks',
    access: 'session',
    summary:
      'The upload page for photos from guests (M33): the deck and moment, your own photos on it and how many more you may add. 404 unless the instance and the deck take photos on this moment and it isn’t covered.',
  },
  {
    method: 'post',
    path: '/api/guest-photos/{ref}/{moment}',
    tag: 'Decks',
    access: 'session',
    summary:
      'Add a photo to a moment (M33), signed in (`multipart/form-data`: `file`, and an optional `caption` of up to 200 characters). It is resized and stored without its metadata, counts against the deck maker’s storage, and waits for an owner. 429 beyond 20 in ten minutes or 10 waiting, 409 `full` at 30 on a deck, 403 `quota` when the deck has no room.',
  },
  {
    method: 'delete',
    path: '/api/guest-photos/{ref}/photos/{id}',
    tag: 'Decks',
    access: 'session',
    summary:
      'Take back a photo you added (M33) and its files, until an owner has approved it (409 `approved` after).',
    ok: noContent,
  },
  {
    method: 'put',
    path: '/api/guestbook/{ref}/{moment}/reaction',
    tag: 'Decks',
    access: 'session',
    summary: 'React to a moment (M32), one reaction per person per moment; `DELETE` takes it back.',
    body: 'Reaction',
    ok: noContent,
  },
  {
    method: 'post',
    path: '/api/admin/reports/greeting/{id}',
    tag: 'Reports',
    access: 'session',
    summary:
      'Admins: dismiss a greeting’s open reports, hide it (`hide`), or disable the account of whoever wrote it (`ban`), which hides it too.',
    body: 'ReportAction',
    ok: noContent,
  },
  {
    method: 'post',
    path: '/api/admin/reports/deck/{deck}',
    tag: 'Reports',
    access: 'session',
    summary:
      'Admins: dismiss a deck’s open reports, take it out of search results, disable it for visitors, or disable the account of whoever made it.',
    body: 'ReportAction',
    ok: noContent,
  },
];

const ACCESS_WORDS: Record<Route['access'], string> = {
  public: 'A deck shared by link needs nothing; any other, a member’s token or session.',
  read: 'A token with read access, or a session.',
  write: 'A token with read and write access, or a session.',
  session: 'The management app only: tokens can’t reach it.',
};

export function openApiDocument(baseUrl: URL): Json {
  const paths: Record<string, Record<string, Json>> = {};
  for (const r of ROUTES) {
    const parameters = [
      ...(r.path.includes('{deck}') ? [deckParam] : []),
      ...(r.path.includes('{event}') ? [eventParam] : []),
      ...(r.path.includes('{id}') ? [{ ...deckParam, name: 'id' }] : []),
      ...(r.query ?? []).map((q) => ({
        name: q.name,
        in: 'query',
        required: q.required ?? false,
        description: q.description,
        schema: q.schema ?? { type: 'string' },
      })),
    ];
    (paths[r.path] ??= {})[r.method] = {
      summary: r.summary,
      tags: [r.tag],
      description: ACCESS_WORDS[r.access],
      security:
        r.access === 'public'
          ? [{}, { token: [] }, { session: [] }]
          : r.access === 'session'
            ? [{ session: [] }]
            : [{ token: [r.access] }, { session: [] }],
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(r.body
        ? {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: ref(r.body) } },
            },
          }
        : {}),
      responses: {
        [r.ok === noContent ? '204' : '200']: r.ok ?? { description: 'OK' },
        default: json('Error', 'Something went wrong; `error` says what'),
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Daymark API',
      version: API_VERSION,
      description:
        '`/api/v1` is the versioned integration API: it changes only by adding to it. The other routes are the management app’s own, described here and usable with a token, and may change between releases; each release notes it. Send a personal access token as `Authorization: Bearer dmk_…`.',
    },
    servers: [{ url: baseUrl.origin }],
    components: {
      securitySchemes: {
        token: {
          type: 'http',
          scheme: 'bearer',
          description: 'A personal access token from your account screen.',
        },
        session: { type: 'apiKey', in: 'cookie', name: 'daymark.session_token' },
      },
      schemas: {
        Deck: schema(DeckSchema),
        Event: schema(EventSchema),
        DeckCreate: schema(DeckCreateSchema),
        DeckPatch: schema(DeckPatchSchema),
        EventCreate: schema(EventCreateSchema),
        EventPatch: schema(EventPatchSchema),
        Reorder: schema(ReorderSchema),
        ReportCreate: schema(ReportCreateSchema),
        ReportAction: schema(ReportActionSchema),
        GreetingCreate: schema(GreetingCreateSchema),
        Reaction: schema(ReactionSchema),
        GuestPostDecision: schema(GuestPostDecisionSchema),
        InstanceSettings: schema(InstanceSettingsSchema),
        SettingsPatch: schema(SettingsPatchSchema),
        AppAuthorize: schema(AppAuthorizeSchema),
        AppToken: schema(AppTokenSchema),
        TokenCreate: schema(TokenCreateSchema),
        WebhookPut: schema(WebhookPutSchema),
        CollectionCreate: schema(CollectionCreateSchema),
        CollectionPatch: schema(CollectionPatchSchema),
        LibraryPatch: schema(LibraryPatchSchema),
        LibraryMove: schema(LibraryMoveSchema),
        LibraryDelete: schema(LibraryDeleteSchema),
        LibraryImage: {
          type: 'object',
          required: ['id', 'key', 'collectionId', 'collection', 'width', 'height'],
          properties: {
            id: { type: 'string' },
            key: { type: 'string', description: 'The storage key a moment points at.' },
            collectionId: { type: 'string' },
            collection: { type: 'string', description: 'The collection’s name.' },
            alt: { type: 'string' },
            focus: FOCUS,
            width: { type: 'integer' },
            height: { type: 'integer' },
          },
        },
        LibraryCollection: {
          type: 'object',
          required: ['id', 'name', 'position', 'coverId', 'cover', 'count'],
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            position: { type: 'integer' },
            coverId: { type: ['string', 'null'], description: 'The cover an admin chose.' },
            cover: {
              description: 'The picture shown for it: the chosen cover, else its first image.',
              oneOf: [
                {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    key: { type: 'string' },
                    alt: { type: 'string' },
                    focus: FOCUS,
                  },
                },
                { type: 'null' },
              ],
            },
            count: { type: 'integer' },
          },
        },
        Me: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            email: { type: 'string' },
            name: { type: 'string' },
            role: { enum: ['admin', 'user'], description: 'Always `user` for a token.' },
          },
        },
        DeckRef: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            url: { type: 'string', format: 'uri' },
          },
        },
        NextAnswer: {
          type: 'object',
          required: ['now', 'deck', 'next'],
          properties: {
            now: { type: 'string', format: 'date-time' },
            deck: { oneOf: [ref('DeckRef'), { type: 'null' }], description: 'The deck asked for.' },
            next: {
              oneOf: [MOMENT_TIME, { type: 'null' }],
              description: '`null`: nothing to count down to.',
            },
          },
        },
        Error: {
          type: 'object',
          properties: {
            error: { type: 'string' },
            code: { type: 'string' },
            issues: {
              type: 'array',
              items: {
                type: 'object',
                properties: { path: { type: 'string' }, message: { type: 'string' } },
              },
            },
          },
        },
      },
    },
    paths,
  };
}

const DOCS_CSS = `
.intro{display:flex;flex-direction:column;gap:20px;padding-top:40px;padding-bottom:40px}
.intro p,.part p,.part li{font-size:16px;line-height:1.65;color:var(--muted);margin:0;max-width:760px}
.part{display:flex;flex-direction:column;gap:18px;padding-bottom:56px}
.part h2{font-size:36px}
.routes{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.routes li{display:grid;grid-template-columns:72px minmax(0,1fr);gap:4px 16px;background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:14px 18px;max-width:none}
.routes .m{font:500 13px/1.9 var(--sans,inherit);letter-spacing:.08em;text-transform:uppercase;color:var(--ink)}
.routes code{font-size:15px;color:var(--ink);word-break:break-all}
.routes .d{grid-column:2;font-size:15px}
.routes .a{grid-column:2;font-size:13px}
.part .terminal{border-radius:14px;padding:22px 26px;overflow-x:auto}
.part ul{padding-left:20px;display:flex;flex-direction:column;gap:6px}
@media (max-width:560px){.routes li{grid-template-columns:1fr}.routes .d,.routes .a{grid-column:1}}`;

/** `code` spans for text written with backticks, everything else escaped. */
const md = (text: string) =>
  text
    .split('`')
    .map((part, i) => (i % 2 ? `<code>${esc(part)}</code>` : esc(part)))
    .join('');

/** The API as a page: how to sign requests, versioning, every route, webhooks, and examples. */
export function apiDocsPage(options: {
  baseUrl: URL;
  assets: PageAssets;
  canJoin: boolean;
}): string {
  const origin = options.baseUrl.origin;
  const tags = [...new Set(ROUTES.map((r) => r.tag))];
  const sections = tags
    .map((tag) => {
      const items = ROUTES.filter((r) => r.tag === tag)
        .map(
          (r) =>
            `<li><span class="m">${r.method}</span><code>${esc(r.path)}</code><span class="d">${md(r.summary)}</span><span class="a muted">${esc(ACCESS_WORDS[r.access])}</span></li>`,
        )
        .join('');
      return `<section class="wrap part" aria-labelledby="t-${esc(tag.toLowerCase().replace(/\W+/g, '-'))}"><h2 id="t-${esc(tag.toLowerCase().replace(/\W+/g, '-'))}">${esc(tag === 'v1' ? 'What’s next (v1)' : tag)}</h2><ul class="routes">${items}</ul></section>`;
    })
    .join('\n');
  const homeAssistant = `rest:
  - resource: ${origin}/api/v1/next?deck=YOUR-DECK
    headers:
      Authorization: Bearer dmk_YOUR_TOKEN
    scan_interval: 900
    sensor:
      - name: Next moment
        value_template: "{{ value_json.next.headline if value_json.next else 'Nothing yet' }}"
      - name: Days to go
        unit_of_measurement: days
        value_template: "{{ value_json.next.days if value_json.next else none }}"`;
  const verify = `// Node: check a webhook's signature before trusting it.
import { createHmac, timingSafeEqual } from 'node:crypto';

function verified(secret, body, header) {
  const { t, v1 } = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const expected = createHmac('sha256', secret).update(\`\${t}.\${body}\`).digest('hex');
  const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300;
  return fresh && timingSafeEqual(Buffer.from(v1, 'hex'), Buffer.from(expected, 'hex'));
}`;
  const claudeCode = `claude mcp add --transport http daymark ${origin}/mcp --header "Authorization: Bearer dmk_YOUR_TOKEN"`;
  return `${siteHead({
    path: '/api/docs',
    title: 'API · Daymark',
    description:
      'Daymark’s API: personal access tokens, what is next in a deck, e-ink pictures and webhooks.',
    baseUrl: options.baseUrl,
    indexed: false,
    assets: options.assets,
    css: DOCS_CSS,
  })}
<body>
${siteHeader(options.canJoin, { how: '/#how', selfHost: '/self-hosting' })}
<main>
<section class="wrap intro">
<h1><span class="eyebrow">API</span> Count down <em>anywhere</em>.</h1>
<p class="lead">Show what is next on a home dashboard, an e-ink frame or in a script. Make a personal access token in your account (read only, or read and write) and send it as <code>Authorization: Bearer dmk_…</code>. A token sees only your own decks.</p>
<p><code>/api/v1</code> is the versioned API for integrations: it only grows, and a change that would break it gets <code>/api/v2</code> beside it. The other routes are the management app’s own: usable with a token, but they may change between releases. The machine-readable description is <a href="/api/openapi.json">/api/openapi.json</a> (OpenAPI 3.1).</p>
</section>
${sections}
<section class="wrap part" aria-labelledby="webhooks">
<h2 id="webhooks">Webhooks</h2>
<p>In a deck’s settings, give an address and Daymark posts JSON to it when one of the deck’s moments arrives (<code>"type": "moment.arrived"</code>), when a covered moment is revealed before its time (<code>"moment.revealed"</code>), or when you send a test (<code>"ping"</code>). A moment that arrives while still covered is sent as “A surprise”, without its own words, with <code>"covered": true</code> and the reveal’s time in place of its own. Each call carries <code>Daymark-Event</code>, <code>Daymark-Delivery</code> (a unique id) and <code>Daymark-Signature: t=&lt;unix seconds&gt;,v1=&lt;hex&gt;</code>: an HMAC-SHA256, with the webhook’s secret, of the seconds, a full stop and the body. A server that is down gets one more try; moments that arrive while Daymark itself is off are sent when it starts again, up to a day late.</p>
<div class="terminal"><pre><code>${esc(verify)}</code></pre></div>
</section>
<section class="wrap part" aria-labelledby="mcp">
<h2 id="mcp">AI assistants (MCP)</h2>
<p>When an admin switches it on in Settings, <code>/mcp</code> speaks the Model Context Protocol (Streamable HTTP, JSON answers, no session) for Claude Code, Claude Desktop and other MCP clients. It takes a personal access token in the <code>Authorization</code> header and nothing else: there is no OAuth sign-in. The tools list and read decks, say what is next, give a deck’s link with a QR code and search photographs; a read-and-write token may also make decks and add, edit and delete moments and their photographs. Each acts as the API does for the token’s person, and a person may call it 120 times a minute. Your account’s Access tokens panel has the lines for Claude Code and Claude Desktop with your token filled in.</p>
<div class="terminal"><pre><code>${esc(claudeCode)}</code></pre></div>
</section>
<section class="wrap part" aria-labelledby="examples">
<h2 id="examples">Home Assistant and e-ink frames</h2>
<p>Daymark has an <a href="https://github.com/sayang-studio/daymark-home-assistant">integration for Home Assistant</a>, installed through HACS. Give it this server’s address and a read-only token, and each of your decks gets its next moment, the days left, a calendar and a picture, set up without any YAML. To install nothing, use a REST sensor in <code>configuration.yaml</code>, read every quarter of an hour:</p>
<div class="terminal"><pre><code>${esc(homeAssistant)}</code></pre></div>
<p>An e-ink frame that shows a picture from an address can use <code>${esc(origin)}/api/v1/next.png?deck=YOUR-DECK&amp;width=800&amp;height=480</code>; one that shows text, <code>/api/v1/next.txt</code>. A deck shared by link needs no token; for any other, send one in the <code>Authorization</code> header.</p>
</section>
</main>
${siteFooter()}
</body>
</html>`;
}

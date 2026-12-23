// The MCP endpoint (M41): Claude Code, Claude Desktop and other MCP clients read and edit decks
// with a personal access token. Streamable HTTP without a server-side session, written as a small
// JSON-RPC handler so the same code runs on Node and Workers. Every tool is a thin wrapper that
// sends a request into Daymark's own API with the caller's token, so membership, roles, covered
// moments, quotas and a token's scope are decided in one place.

import {
  AfterDaySchema,
  DeckAccessSchema,
  DeckCreateSchema,
  DeckOrderSchema,
  EventCreateSchema,
  IdSchema,
  ImageCreditSchema,
  ImageUrlSchema,
  LOOK_KEYS,
  StorageKeySchema,
  ThemeIdSchema,
  deckPath,
  isCovered,
  momentPath,
  type DeckEvent,
  type Image,
  type ImageCredit,
  type ImageInput,
  type LibraryCollection,
  type LibraryImage,
  type MemberDeck,
  type PhotoProvider,
  type ThemeOverride,
  type TokenScope,
} from '@daymark/core';
import { getSettings, type Db, type User } from '@daymark/db';
import { grayPng } from '@daymark/storage';
import { Hono, type Context } from 'hono';
import { encode } from 'uqr';
import { z } from 'zod';

import { limiter } from './limits';
import { logError } from './log';
import type { TokenHasher } from './secrets';
import { bearerToken, invalidToken, tokenUser } from './tokens';

/** The protocol versions this endpoint speaks, newest first. */
export const MCP_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
/** Calls one token may make a minute; a client looping on a tool shouldn't hold up the server. */
export const MCP_CALLS_PER_MINUTE = 120;
/** The most messages in one JSON-RPC batch (older protocol versions allow batches). */
export const MCP_MAX_BATCH = 20;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type RpcId = string | number | null;
type RpcMessage = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
type ToolContent =
  { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type ToolResult = { content: ToolContent[]; isError?: boolean };

/** The API as a tool sees it: a request with the caller's token, answered by Daymark itself. */
type Call = (method: string, path: string, body?: unknown) => Promise<Response>;

type Tool<S extends z.ZodType = z.ZodType> = {
  name: string;
  title: string;
  description: string;
  input: S;
  /** Changes something: offered to write tokens only. */
  writes: boolean;
  destructive?: boolean;
  /** Offered only when this holds, such as a photo provider being configured. */
  when?: (ctx: ToolEnv) => boolean;
  /** The input as listed here, when this Daymark takes less than `input` does. */
  listedInput?: (ctx: ToolEnv) => z.ZodType;
  run: (args: z.infer<S>, ctx: ToolEnv) => Promise<ToolResult>;
};
type ToolEnv = { call: Call; baseUrl: URL; now: number; photos: PhotoProvider[] };

const tool = <S extends z.ZodType>(t: Tool<S>): Tool => t as unknown as Tool;

const text = (value: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
});
const failure = (message: string): ToolResult => ({
  content: [{ type: 'text', text: message }],
  isError: true,
});

/** An API answer as JSON, or the tool error that says why it was refused. */
async function json<T>(
  res: Response,
): Promise<{ ok: true; value: T } | { ok: false; error: ToolResult }> {
  if (res.ok) return { ok: true, value: (res.status === 204 ? null : await res.json()) as T };
  let message = `Daymark answered ${String(res.status)}`;
  try {
    const body = (await res.json()) as { error?: unknown; code?: unknown };
    if (typeof body.error === 'string') message = body.error;
    if (body.code === 'token-scope') message = 'This token is read only, or can’t do that';
  } catch {
    // Not JSON: keep the status.
  }
  if (res.status === 404) message = 'Not found: no such deck or moment, or you aren’t on it';
  return { ok: false, error: failure(message) };
}

const ref = (deck: Pick<MemberDeck, 'id' | 'slug'>) => deck.slug ?? deck.id;

/** Photographs as a tool shows them: by position, which the photo tools take, from 1. */
function photosOut(list: readonly Image[]) {
  return list.map((image, i) => ({
    position: i + 1,
    alt: image.alt ?? null,
    ...(image.credit ? { by: image.credit.name } : {}),
    from: image.source.kind,
    ...(image.source.kind === 'library' ? { libraryKey: image.source.key } : {}),
    ...(image.focus ? { focus: image.focus } : {}),
    ...(image.video ? { video: image.video.kind } : {}),
  }));
}

/** A moment as a tool shows it. A covered one (M25) is as the API gave it: covered for a viewer. */
function momentOut(deck: MemberDeck, event: DeckEvent, env: ToolEnv) {
  return {
    id: event.id,
    headline: event.headline,
    eyebrow: event.eyebrow ?? null,
    localDateTime: event.localDateTime,
    timeZone: event.timeZone,
    repeat: event.repeat ?? null,
    reveal: event.reveal ?? null,
    covered: isCovered(event, env.now),
    arrivalText: event.arrivalText ?? null,
    route: event.route ?? null,
    visible: event.visible,
    photos: photosOut(event.images),
    memory: event.memory
      ? { note: event.memory.note ?? null, photos: event.memory.images.length }
      : null,
    url: new URL(momentPath(ref(deck), event.id), env.baseUrl).href,
  };
}

function deckOut(deck: MemberDeck, env: ToolEnv) {
  return {
    id: deck.id,
    name: deck.name,
    description: deck.description ?? null,
    yourRole: deck.membership.role,
    access: deck.access,
    enabled: deck.enabled,
    archived: !!deck.archived,
    photos: (deck.images ?? []).length,
    url: new URL(deckPath(ref(deck)), env.baseUrl).href,
  };
}

/** A QR code of `text` as a PNG, black on white, eight pixels a module. */
export async function qrPng(text: string): Promise<Uint8Array> {
  const { data, size } = encode(text, { ecc: 'M', border: 2 });
  const scale = 8;
  const side = size * scale;
  const pixels = new Uint8Array(side * side).fill(255);
  data.forEach((row, y) =>
    row.forEach((on, x) => {
      if (!on) return;
      for (let dy = 0; dy < scale; dy++) {
        pixels.fill(
          0,
          (y * scale + dy) * side + x * scale,
          (y * scale + dy) * side + (x + 1) * scale,
        );
      }
    }),
  );
  return grayPng(side, side, pixels);
}

const base64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
};

const DeckArg = IdSchema.describe('The deck’s id, from list_decks');
const MomentArg = IdSchema.describe('The moment’s id, from get_deck');
const momentFields = {
  headline: EventCreateSchema.shape.headline.describe(
    'What the moment is, such as “Mum’s birthday”',
  ),
  localDateTime: EventCreateSchema.shape.localDateTime.describe(
    'The wall-clock date and time where it happens, YYYY-MM-DDTHH:mm, without an offset',
  ),
  timeZone: EventCreateSchema.shape.timeZone.describe(
    'The IANA time zone where it happens, such as Europe/Copenhagen',
  ),
  eyebrow: EventCreateSchema.shape.eyebrow.describe('A short line above the headline'),
  arrivalText: EventCreateSchema.shape.arrivalText.describe('What the deck says when it arrives'),
  route: EventCreateSchema.shape.route.describe(
    'A journey drawn as a flight arc: from, an optional stop via, and to, as short place names or airport codes such as AAL; null for none',
  ),
  repeat: EventCreateSchema.shape.repeat.describe('Repeats every year or month; null for once'),
  reveal: EventCreateSchema.shape.reveal.describe(
    'Keeps it a surprise: visitors see a cover until this local date and time in this zone',
  ),
  visible: EventCreateSchema.shape.visible.describe('Shown to visitors; true unless said'),
};
const MomentCreateInput = z.object({ deck: DeckArg, ...momentFields }).strict();
const MomentEditInput = z
  .object({
    deck: DeckArg,
    moment: MomentArg,
    headline: momentFields.headline.optional(),
    localDateTime: momentFields.localDateTime.optional(),
    timeZone: momentFields.timeZone.optional(),
    eyebrow: momentFields.eyebrow,
    arrivalText: momentFields.arrivalText,
    route: momentFields.route,
    repeat: momentFields.repeat,
    reveal: momentFields.reveal,
    visible: momentFields.visible,
  })
  .strict();

/** Images as the API takes them back, so adding one keeps the others. */
const imageInputs = (list: readonly Image[]) =>
  list.map(({ source, focus, alt, credit, video }) => ({
    source,
    ...(focus ? { focus } : {}),
    ...(alt === undefined ? {} : { alt }),
    ...(credit ? { credit } : {}),
    ...(video ? { video } : {}),
  }));

const PhotoArg = z
  .number()
  .int()
  .min(1)
  .describe('The photograph’s position, from 1, as get_deck lists it');
const PhotoTarget = {
  deck: DeckArg,
  moment: MomentArg.optional().describe(
    'The moment’s id; left out, the deck’s own photographs (the slideshow behind every moment without photographs of its own)',
  ),
};

type Saved = { ok: true; deck: MemberDeck; images: Image[] } | { ok: false; error: ToolResult };

/**
 * Changes a moment's or the deck's photographs, sent back whole as the editor does, with the
 * version they were read at (M45). If someone saved in between, it reads them again and tries
 * once more, so neither save drops the other's photographs.
 */
export async function changePhotos(
  env: ToolEnv,
  target: { deck: string; moment?: string | undefined },
  change: (list: ImageInput[], deck: MemberDeck) => ImageInput[] | string,
): Promise<Saved> {
  for (let attempt = 0; ; attempt++) {
    const got = await json<MemberDeck>(await env.call('GET', `/api/decks/${target.deck}`));
    if (!got.ok) return got;
    const deck = got.value;
    if (deck.membership.role === 'viewer') {
      return { ok: false, error: failure('Viewers can’t change decks') };
    }
    const event =
      target.moment === undefined ? null : deck.events.find((e) => e.id === target.moment);
    if (event === undefined) return { ok: false, error: failure('No such moment') };
    const next = change(imageInputs(event ? event.images : (deck.images ?? [])), deck);
    if (typeof next === 'string') return { ok: false, error: failure(next) };
    const version = event ? event.version : deck.version;
    const body = { images: next, ...(version === undefined ? {} : { version }) };
    const res = event
      ? await env.call('PATCH', `/api/decks/${target.deck}/events/${event.id}`, body)
      : await env.call('PATCH', `/api/decks/${target.deck}`, body);
    if (res.status === 409 && attempt === 0) {
      const answer = (await res
        .clone()
        .json()
        .catch(() => null)) as { code?: unknown } | null;
      if (answer?.code === 'stale') continue;
    }
    if (event) {
      const saved = await json<DeckEvent>(res);
      return saved.ok ? { ok: true, deck, images: saved.value.images } : saved;
    }
    const saved = await json<MemberDeck>(res);
    return saved.ok ? { ok: true, deck: saved.value, images: saved.value.images ?? [] } : saved;
  }
}

const photosSaved = (target: { deck: string; moment?: string | undefined }, images: Image[]) =>
  text({
    ...(target.moment === undefined ? { deck: target.deck } : { moment: target.moment }),
    photos: photosOut(images),
  });

/** Which photograph `photo` names in `list`, or why it names none. */
const pick = (list: readonly unknown[], photo: number) =>
  photo > list.length
    ? list.length === 0
      ? 'There are no photographs there'
      : `There ${list.length === 1 ? 'is 1 photograph' : `are ${String(list.length)} photographs`} there`
    : null;

/** The image library (M43), as list_library and add_photo read it. */
async function library(
  env: ToolEnv,
): Promise<
  | { ok: true; images: LibraryImage[]; collections: LibraryCollection[] }
  | { ok: false; error: ToolResult }
> {
  const images = await json<LibraryImage[]>(await env.call('GET', '/api/library'));
  if (!images.ok) return images;
  const collections = await json<LibraryCollection[]>(
    await env.call('GET', '/api/library/collections'),
  );
  if (!collections.ok) return collections;
  return { ok: true, images: images.value, collections: collections.value };
}

const EditDeckInput = z
  .object({
    deck: DeckArg,
    name: DeckCreateSchema.shape.name.optional().describe('The deck’s name'),
    description: z
      .string()
      .trim()
      .max(500)
      .nullable()
      .optional()
      .describe('A line about the deck; null clears it'),
    theme: z
      .union([ThemeIdSchema, z.literal('inherit')])
      .optional()
      .describe(
        'The look: classic, summer, winter, quiet, party or coast, shown as designed; inherit takes this Daymark’s default',
      ),
    slideSeconds: z
      .number()
      .int()
      .min(3)
      .max(60)
      .nullable()
      .optional()
      .describe('The pace: seconds each photograph shows before the next; null for the theme’s'),
    order: DeckOrderSchema.optional().describe(
      'chronological sorts moments by date; manual keeps the order move_moment sets',
    ),
    afterDay: AfterDaySchema.optional().describe(
      'Once a moment’s day is over: keep it counting up, hide it from visitors, or show it as a memory',
    ),
    access: DeckAccessSchema.optional().describe(
      'Who opens the deck: private (members only), link (anyone with it) or password (anyone with the link and the password, which the person sets in Daymark). Owners only.',
    ),
    removePassword: z
      .literal(true)
      .optional()
      .describe(
        'Removes the visitors’ password; choose access private or link with it. A password is only ever set by the person in Daymark’s share dialog. Owners only.',
      ),
  })
  .strict();

const SearchPhotosInput = z
  .object({
    provider: z.enum(['unsplash', 'pexels']),
    query: z.string().trim().min(1).max(100),
    page: z.number().int().min(1).max(50).optional(),
  })
  .strict();

const MoveMomentInput = z
  .object({
    deck: DeckArg,
    moment: MomentArg,
    to: z.number().int().min(1).optional().describe('The position to move it to, from 1'),
    before: MomentArg.optional().describe('Put it just before this moment'),
    after: MomentArg.optional().describe('Put it just after this moment'),
  })
  .strict();

export const TOOLS: Tool[] = [
  tool({
    name: 'list_decks',
    title: 'List decks',
    description:
      'The Daymark decks you are a member of: each a collection of moments counted down to, with its id, your role and its public link.',
    input: z.object({}).strict(),
    writes: false,
    run: async (_args, env) => {
      const got = await json<MemberDeck[]>(await env.call('GET', '/api/decks'));
      if (!got.ok) return got.error;
      return text(
        got.value.map((deck) => ({ ...deckOut(deck, env), moments: deck.events.length })),
      );
    },
  }),
  tool({
    name: 'get_deck',
    title: 'Read a deck',
    description:
      'One deck with all its moments: headline, local date and time with its IANA zone, how it repeats, and whether it is still covered as a surprise. The deck’s own photographs and each moment’s are listed by position, as the photo tools take them.',
    input: z.object({ deck: DeckArg }).strict(),
    writes: false,
    run: async ({ deck }, env) => {
      const got = await json<MemberDeck>(await env.call('GET', `/api/decks/${deck}`));
      if (!got.ok) return got.error;
      return text({
        ...deckOut(got.value, env),
        order: got.value.order,
        afterDay: got.value.afterDay ?? 'keep',
        theme: got.value.theme.preset ?? null,
        slideSeconds: got.value.theme.slideSeconds ?? null,
        hasPassword: !!got.value.hasPassword,
        photos: photosOut(got.value.images ?? []),
        moments: got.value.events.map((e) => momentOut(got.value, e, env)),
      });
    },
  }),
  tool({
    name: 'whats_next',
    title: 'What’s next',
    description:
      'The next moment to come and how long until it, across all your decks or in one. A moment still covered as a surprise shows only when it is revealed.',
    input: z.object({ deck: DeckArg.optional() }).strict(),
    writes: false,
    run: async ({ deck }, env) => {
      const query = deck ? `?deck=${encodeURIComponent(deck)}` : '';
      const got = await json<unknown>(await env.call('GET', `/api/v1/next${query}`));
      return got.ok ? text(got.value) : got.error;
    },
  }),
  tool({
    name: 'share_link',
    title: 'Share link and QR code',
    description:
      'The public link of a deck, or of one of its moments, with a QR code for it, and who can open it.',
    input: z.object({ deck: DeckArg, moment: MomentArg.optional() }).strict(),
    writes: false,
    run: async ({ deck, moment }, env) => {
      const got = await json<MemberDeck>(await env.call('GET', `/api/decks/${deck}`));
      if (!got.ok) return got.error;
      const d = got.value;
      if (moment && !d.events.some((e) => e.id === moment)) return failure('No such moment');
      const url = new URL(moment ? momentPath(ref(d), moment) : deckPath(ref(d)), env.baseUrl).href;
      const who = !d.enabled
        ? 'Switched off: visitors see that it isn’t available. Only members open it in Daymark.'
        : d.access === 'link'
          ? 'Anyone with the link can open it.'
          : d.access === 'password'
            ? 'Anyone with the link and the deck’s password can open it.'
            : 'Private: only its members can open it. Change who can open it in Daymark’s share dialog.';
      return {
        content: [
          { type: 'text', text: JSON.stringify({ url, access: d.access, who }, null, 2) },
          { type: 'image', mimeType: 'image/png', data: base64(await qrPng(url)) },
        ],
      };
    },
  }),
  tool({
    name: 'search_photos',
    title: 'Search photographs',
    description:
      'Search a photo provider for photographs to add to a moment with add_photo; pass the result’s url, alt, credit and id along.',
    input: SearchPhotosInput,
    writes: false,
    when: (env) => env.photos.length > 0,
    listedInput: (env) => SearchPhotosInput.extend({ provider: z.enum(env.photos) }),
    run: async ({ provider, query, page }, env) => {
      if (!env.photos.includes(provider)) {
        return failure(`This Daymark searches ${env.photos.join(' and ')} only`);
      }
      const q = new URLSearchParams({ provider, q: query, page: String(page ?? 1) });
      const got = await json<unknown>(await env.call('GET', `/api/photos/search?${q.toString()}`));
      return got.ok ? text(got.value) : got.error;
    },
  }),
  tool({
    name: 'create_deck',
    title: 'Make a deck',
    description: 'Make a new private deck to gather moments in; share it later in Daymark.',
    input: DeckCreateSchema.pick({ name: true, description: true }).strict(),
    writes: true,
    run: async (args, env) => {
      const got = await json<MemberDeck>(await env.call('POST', '/api/decks', args));
      return got.ok ? text(deckOut(got.value, env)) : got.error;
    },
  }),
  tool({
    name: 'add_moment',
    title: 'Add a moment',
    description:
      'Add a moment to count down to in a deck. Give its time as a local date and time plus the IANA zone where it happens.',
    input: MomentCreateInput,
    writes: true,
    run: async ({ deck, ...input }, env) => {
      const res = await env.call('POST', `/api/decks/${deck}/events`, input);
      const got = await json<DeckEvent>(res);
      if (!got.ok) return got.error;
      return text({ id: got.value.id, headline: got.value.headline, added: true });
    },
  }),
  tool({
    name: 'edit_moment',
    title: 'Edit a moment',
    description:
      'Change a moment’s words or time. Name only what changes; null clears an optional field.',
    input: MomentEditInput,
    writes: true,
    run: async ({ deck, moment, ...patch }, env) => {
      if (Object.keys(patch).length === 0) return failure('Name something to change');
      const res = await env.call('PATCH', `/api/decks/${deck}/events/${moment}`, patch);
      const got = await json<DeckEvent>(res);
      if (!got.ok) return got.error;
      return text({ id: got.value.id, headline: got.value.headline, changed: Object.keys(patch) });
    },
  }),
  tool({
    name: 'delete_moment',
    title: 'Delete a moment',
    description: 'Delete a moment from a deck, with its photographs. It can’t be undone.',
    input: z.object({ deck: DeckArg, moment: MomentArg }).strict(),
    writes: true,
    destructive: true,
    run: async ({ deck, moment }, env) => {
      const got = await json<null>(await env.call('DELETE', `/api/decks/${deck}/events/${moment}`));
      return got.ok ? text({ deleted: moment }) : got.error;
    },
  }),
  tool({
    name: 'add_photo',
    title: 'Add a photograph',
    description:
      'Add a photograph to a moment, after the ones it has; leave out the moment to add it to the deck’s own photographs, the slideshow behind every moment without photographs of its own. Give either a web address (from search_photos, pass its url, alt, credit and id) or an image library key from list_library.',
    input: z
      .object({
        ...PhotoTarget,
        url: ImageUrlSchema.optional().describe('An https address of the photograph'),
        libraryKey: StorageKeySchema.optional().describe('An image’s key from list_library'),
        alt: z.string().trim().max(200).optional().describe('What the photograph shows'),
        credit: ImageCreditSchema.optional().describe('The credit from search_photos'),
        id: z.string().max(64).optional().describe('The id from search_photos'),
      })
      .strict(),
    writes: true,
    run: async ({ deck, moment, url, libraryKey, alt, credit, id }, env) => {
      if ((url === undefined) === (libraryKey === undefined)) {
        return failure('Give either a url or a libraryKey');
      }
      let image: ImageInput;
      if (libraryKey !== undefined) {
        const lib = await library(env);
        if (!lib.ok) return lib.error;
        const found = lib.images.find((i) => i.key === libraryKey);
        if (!found) return failure('No such image in the library: see list_library');
        const text = alt ?? found.alt;
        image = {
          source: { kind: 'library', key: libraryKey },
          ...(text ? { alt: text } : {}),
          ...(found.focus ? { focus: found.focus } : {}),
        };
      } else {
        image = {
          source: { kind: 'url', url: url ?? '' },
          ...(alt ? { alt } : {}),
          ...(credit ? { credit: credit satisfies ImageCredit } : {}),
        };
      }
      const target = { deck, moment };
      const saved = await changePhotos(env, target, (list) => [...list, image]);
      if (!saved.ok) return saved.error;
      // Unsplash asks to hear when one of its photographs is used (as the editor does).
      if (url !== undefined && credit?.provider === 'unsplash' && id) {
        await env.call('POST', `/api/photos/unsplash/${encodeURIComponent(id)}/download`);
      }
      return photosSaved(target, saved.images);
    },
  }),
  tool({
    name: 'remove_photo',
    title: 'Remove a photograph',
    description:
      'Take a photograph off a moment, or off the deck’s own photographs when the moment is left out. The others close up behind it.',
    input: z.object({ ...PhotoTarget, photo: PhotoArg }).strict(),
    writes: true,
    destructive: true,
    run: async ({ deck, moment, photo }, env) => {
      const target = { deck, moment };
      const saved = await changePhotos(
        env,
        target,
        (list) => pick(list, photo) ?? list.filter((_, i) => i !== photo - 1),
      );
      return saved.ok ? photosSaved(target, saved.images) : saved.error;
    },
  }),
  tool({
    name: 'move_photo',
    title: 'Move a photograph',
    description:
      'Move a photograph to another position among a moment’s photographs, or the deck’s own when the moment is left out. Position 1 shows first.',
    input: z
      .object({
        ...PhotoTarget,
        photo: PhotoArg,
        to: z.number().int().min(1).describe('The position to move it to, from 1'),
      })
      .strict(),
    writes: true,
    run: async ({ deck, moment, photo, to }, env) => {
      const target = { deck, moment };
      const saved = await changePhotos(env, target, (list) => {
        const wrong = pick(list, photo) ?? pick(list, to);
        if (wrong) return wrong;
        const next = list.filter((_, i) => i !== photo - 1);
        next.splice(to - 1, 0, list[photo - 1] as ImageInput);
        return next;
      });
      return saved.ok ? photosSaved(target, saved.images) : saved.error;
    },
  }),
  tool({
    name: 'edit_photo',
    title: 'Edit a photograph',
    description:
      'Change a photograph’s alt text (what it shows, read aloud to people who can’t see it) or its focus point (kept in view when it is cropped). Null clears either.',
    input: z
      .object({
        ...PhotoTarget,
        photo: PhotoArg,
        alt: z.string().trim().max(200).nullable().optional().describe('What the photograph shows'),
        focus: z
          .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
          .strict()
          .nullable()
          .optional()
          .describe('The point to keep in view, each from 0 (left, top) to 1; null centres it'),
      })
      .strict(),
    writes: true,
    run: async ({ deck, moment, photo, alt, focus }, env) => {
      if (alt === undefined && focus === undefined) return failure('Name something to change');
      const target = { deck, moment };
      const saved = await changePhotos(env, target, (list) => {
        const wrong = pick(list, photo);
        if (wrong) return wrong;
        return list.map((image, i) => {
          if (i !== photo - 1) return image;
          const { alt: oldAlt, focus: oldFocus, ...rest } = image;
          const nextAlt = alt === undefined ? oldAlt : (alt ?? undefined);
          const nextFocus = focus === undefined ? oldFocus : (focus ?? undefined);
          return {
            ...rest,
            ...(nextAlt ? { alt: nextAlt } : {}),
            ...(nextFocus ? { focus: nextFocus } : {}),
          };
        });
      });
      return saved.ok ? photosSaved(target, saved.images) : saved.error;
    },
  }),
  tool({
    name: 'list_library',
    title: 'List the image library',
    description:
      'The photographs this Daymark keeps in its image library, by collection, each with its key and alt text; add one to a moment or a deck with add_photo’s libraryKey.',
    input: z
      .object({
        collection: z.string().trim().max(60).optional().describe('Only this collection, by name'),
      })
      .strict(),
    writes: false,
    run: async ({ collection }, env) => {
      const lib = await library(env);
      if (!lib.ok) return lib.error;
      if (lib.collections.length === 0) {
        return failure('This Daymark’s image library is empty or switched off');
      }
      const wanted = collection?.toLocaleLowerCase();
      const chosen = lib.collections.filter(
        (c) => wanted === undefined || c.name.toLocaleLowerCase() === wanted,
      );
      if (chosen.length === 0) {
        return failure(
          `No collection called ${collection ?? ''}. There are: ${lib.collections.map((c) => c.name).join(', ')}`,
        );
      }
      return text(
        chosen.map((c) => ({
          collection: c.name,
          ...(c.description ? { description: c.description } : {}),
          images: lib.images
            .filter((i) => i.collectionId === c.id)
            .map((i) => ({ libraryKey: i.key, alt: i.alt ?? null })),
        })),
      );
    },
  }),
  tool({
    name: 'edit_deck',
    title: 'Edit a deck',
    description:
      'Change a deck’s name, description, theme and pace, the order of its moments, what visitors see once a moment’s day is over, and who can open it. Name only what changes. Who can open it is for owners only, and a password is only ever set by the person in Daymark: this tool can keep one or remove it.',
    input: EditDeckInput,
    writes: true,
    run: async ({ deck, theme, slideSeconds, removePassword, ...rest }, env) => {
      if (
        Object.keys(rest).length === 0 &&
        theme === undefined &&
        slideSeconds === undefined &&
        removePassword === undefined
      ) {
        return failure('Name something to change');
      }
      for (let attempt = 0; ; attempt++) {
        const got = await json<MemberDeck>(await env.call('GET', `/api/decks/${deck}`));
        if (!got.ok) return got.error;
        const current = got.value;
        if (current.membership.role === 'viewer') return failure('Viewers can’t change decks');
        const access = rest.access ?? current.access;
        if (access === 'password' && (removePassword || !current.hasPassword)) {
          return failure(
            removePassword
              ? 'A deck shared with a password needs one: choose access private or link with removePassword'
              : 'This deck has no password yet: the person sets one in Daymark’s share dialog',
          );
        }
        const patch: Record<string, unknown> = { ...rest };
        if (removePassword) patch.password = null;
        if (theme !== undefined || slideSeconds !== undefined) {
          let next: ThemeOverride = { ...current.theme };
          if (theme !== undefined) {
            // A theme shows as designed: the deck's own colour, font and motion tweaks go, as in
            // the management app's theme picker.
            const look = LOOK_KEYS as readonly string[];
            const { preset: _old, ...kept } = next;
            void _old;
            next = Object.fromEntries(
              Object.entries(kept).filter(([key]) => !look.includes(key)),
            ) as ThemeOverride;
            if (theme !== 'inherit') next.preset = theme;
          }
          if (slideSeconds === null) delete next.slideSeconds;
          else if (slideSeconds !== undefined) next.slideSeconds = slideSeconds;
          patch.theme = next;
          // The theme goes back whole, so it names the version it was read at (M45): a change
          // made meanwhile is read again once rather than overwritten.
          if (current.version !== undefined) patch.version = current.version;
        }
        const res = await env.call('PATCH', `/api/decks/${deck}`, patch);
        if (res.status === 409 && attempt === 0) {
          const answer = (await res
            .clone()
            .json()
            .catch(() => null)) as { code?: unknown } | null;
          if (answer?.code === 'stale') continue;
        }
        const saved = await json<MemberDeck>(res);
        if (!saved.ok) return saved.error;
        const d = saved.value;
        return text({
          ...deckOut(d, env),
          order: d.order,
          afterDay: d.afterDay ?? 'keep',
          theme: d.theme.preset ?? null,
          slideSeconds: d.theme.slideSeconds ?? null,
          hasPassword: !!d.hasPassword,
        });
      }
    },
  }),
  tool({
    name: 'move_moment',
    title: 'Move a moment',
    description:
      'Move a moment within its deck: to a position (from 1), or just before or after another moment. The order shows while the deck’s order is manual (edit_deck order: manual); a chronological deck sorts by date.',
    input: MoveMomentInput,
    writes: true,
    run: async ({ deck, moment, to, before, after }, env) => {
      if ([to, before, after].filter((x) => x !== undefined).length !== 1) {
        return failure('Give one of to, before or after');
      }
      for (let attempt = 0; ; attempt++) {
        const got = await json<MemberDeck>(await env.call('GET', `/api/decks/${deck}`));
        if (!got.ok) return got.error;
        const ids = got.value.events.map((e) => e.id);
        if (!ids.includes(moment)) return failure('No such moment');
        const others = ids.filter((id) => id !== moment);
        let at: number;
        if (to !== undefined) {
          if (to > ids.length) return failure(`The deck has ${String(ids.length)} moments`);
          at = to - 1;
        } else {
          const other = (before ?? after) as string;
          if (other === moment) return failure('Name another moment');
          const i = others.indexOf(other);
          if (i < 0) return failure('No such moment to put it next to');
          at = before === undefined ? i + 1 : i;
        }
        others.splice(at, 0, moment);
        const res = await env.call('PUT', `/api/decks/${deck}/events/order`, { ids: others });
        // A moment added or deleted meanwhile: read the order again and try once more, as photos do.
        if (res.status === 400 && attempt === 0) continue;
        const saved = await json<null>(res);
        if (!saved.ok) return saved.error;
        const headline = new Map(got.value.events.map((e) => [e.id, e.headline]));
        return text({
          order: others.map((id, i) => ({ position: i + 1, id, headline: headline.get(id) ?? '' })),
          ...(got.value.order === 'chronological'
            ? {
                note: 'This deck sorts its moments by date; set edit_deck order: manual to show this order',
              }
            : {}),
        });
      }
    },
  }),
];

/** The tools a token of `scope` is offered here. */
export const toolsFor = (scope: TokenScope, env: ToolEnv) =>
  TOOLS.filter((t) => (scope === 'write' || !t.writes) && (t.when?.(env) ?? true));

const schemaOf = (s: z.ZodType) => {
  const schema: Record<string, unknown> = z.toJSONSchema(s, {
    io: 'input',
    unrepresentable: 'any',
  });
  delete schema.$schema;
  return schema;
};

const listed = (t: Tool, env: ToolEnv) => ({
  name: t.name,
  title: t.title,
  description: t.description,
  inputSchema: schemaOf(t.listedInput?.(env) ?? t.input),
  annotations: {
    title: t.title,
    readOnlyHint: !t.writes,
    destructiveHint: !!t.destructive,
    openWorldHint: false,
  },
});

/** What `tools/list` answers. */
export const toolList = (scope: TokenScope, env: ToolEnv) =>
  toolsFor(scope, env).map((t) => listed(t, env));

const rpcError = (id: RpcId, code: number, message: string) => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
});
const rpcResult = (id: RpcId, result: Json | object) => ({ jsonrpc: '2.0', id, result });

export function mcpApi({
  db,
  hashToken,
  baseUrl,
  now,
  photos,
  dispatch,
}: {
  db: Db;
  hashToken: TokenHasher;
  baseUrl: URL;
  now: () => number;
  photos: PhotoProvider[];
  /** Sends a request into this Daymark's own app, with the context of the request it came from. */
  dispatch: (c: Context, request: Request) => Promise<Response>;
}) {
  const app = new Hono();
  const allowed = limiter(MCP_CALLS_PER_MINUTE, 60_000);

  // No server-to-client stream and no session to end: only POST is spoken here.
  app.on(['GET', 'DELETE'], '/', (c) => {
    if (!getSettings(db).mcp) return c.json({ error: 'Not found' }, 404);
    c.header('Allow', 'POST');
    return c.json({ error: 'Send JSON-RPC requests with POST' }, 405);
  });

  app.post('/', async (c) => {
    if (!getSettings(db).mcp) return c.json({ error: 'Not found' }, 404);
    // A browser page on another site can't use this, even with a token it somehow holds.
    const origin = c.req.header('origin');
    if (origin && origin !== baseUrl.origin) return c.json({ error: 'Origin not allowed' }, 403);
    const token = bearerToken(c);
    if (!token) {
      c.header('WWW-Authenticate', 'Bearer realm="daymark"');
      return c.json({ error: 'Send a Daymark access token as Authorization: Bearer dmk_…' }, 401);
    }
    const t = now();
    const found = await tokenUser(db, hashToken, token, new Date(t));
    if (!found) return invalidToken(c);
    if (!allowed(found.user.id, t)) {
      c.header('Retry-After', '60');
      return c.json({ error: 'Too many calls. Wait a minute.' }, 429);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(rpcError(null, -32700, 'Parse error'), 400);
    }

    const call: Call = (method, path, json) => {
      const headers = new Headers({ authorization: `Bearer ${token}`, accept: 'application/json' });
      if (json !== undefined) headers.set('content-type', 'application/json');
      return dispatch(
        c,
        new Request(new URL(path, baseUrl), {
          method,
          headers,
          ...(json === undefined ? {} : { body: JSON.stringify(json) }),
        }),
      );
    };
    const env: ToolEnv = { call, baseUrl, now: t, photos };
    const handle = (message: unknown) => answer(message, found, env);

    if (Array.isArray(body)) {
      if (body.length === 0 || body.length > MCP_MAX_BATCH) {
        return c.json(rpcError(null, -32600, 'Invalid request'), 400);
      }
      // Every message in a batch counts against the limit, not just the request carrying them.
      for (let i = 1; i < body.length; i++) {
        if (!allowed(found.user.id, t)) {
          c.header('Retry-After', '60');
          return c.json({ error: 'Too many calls. Wait a minute.' }, 429);
        }
      }
      const answers = (await Promise.all(body.map(handle))).filter((a) => a !== null);
      return answers.length ? c.json(answers) : c.body(null, 202);
    }
    const one = await handle(body);
    return one === null ? c.body(null, 202) : c.json(one);
  });

  return app;
}

/** The answer to one JSON-RPC message, or `null` for a notification or a client's response. */
async function answer(
  message: unknown,
  who: { user: User; scope: TokenScope },
  env: ToolEnv,
): Promise<object | null> {
  if (typeof message !== 'object' || message === null) {
    return rpcError(null, -32600, 'Invalid request');
  }
  const m = message as RpcMessage;
  const hasId = 'id' in m && (typeof m.id === 'string' || typeof m.id === 'number');
  // Notifications (`notifications/initialized`) and a client's responses need no answer.
  if (!hasId) {
    const known = typeof m.method === 'string' || 'result' in m || 'error' in m;
    return known ? null : rpcError(null, -32600, 'Invalid request');
  }
  const id = m.id as string | number;
  if (m.jsonrpc !== '2.0' || typeof m.method !== 'string') {
    return rpcError(id, -32600, 'Invalid request');
  }
  const params = (typeof m.params === 'object' && m.params !== null ? m.params : {}) as Record<
    string,
    unknown
  >;

  switch (m.method) {
    case 'initialize': {
      const asked = params.protocolVersion;
      const version = MCP_VERSIONS.find((v) => v === asked) ?? MCP_VERSIONS[0];
      return rpcResult(id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'daymark', title: 'Daymark', version: '1' },
        instructions:
          'Daymark counts down to moments gathered in decks. Times are a local date and time plus an IANA zone. ' +
          (who.scope === 'read'
            ? 'This token is read only: it can look, not change anything.'
            : 'This token can read and change the decks its person may edit.'),
      });
    }
    case 'ping':
      return rpcResult(id, {});
    case 'tools/list':
      return rpcResult(id, { tools: toolList(who.scope, env) });
    case 'tools/call': {
      const name = params.name;
      const t = TOOLS.find((x) => x.name === name && (x.when?.(env) ?? true));
      if (!t) return rpcError(id, -32602, `Unknown tool: ${String(name)}`);
      if (t.writes && who.scope !== 'write') {
        return rpcResult(
          id,
          failure('This token is read only: make a read-and-write token to change decks'),
        );
      }
      const parsed = t.input.safeParse(params.arguments ?? {});
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const where = issue?.path.length ? `${issue.path.join('.')}: ` : '';
        return rpcResult(id, failure(`${where}${issue?.message ?? 'Not valid'}`));
      }
      try {
        return rpcResult(id, await t.run(parsed.data, env));
      } catch (error) {
        logError('An MCP tool', error);
        return rpcResult(id, failure('Something went wrong'));
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${m.method}`);
  }
}

// Photo search (M29): Unsplash and Pexels as optional integrations, each on only when its key is
// configured. The editor searches through here, so the keys never reach a browser; a photograph
// is added as an https address (both providers want their pictures shown from their own servers)
// with the photographer's credit, which the moment shows as each provider asks.

import {
  ImageCreditSchema,
  ImageUrlSchema,
  type PhotoProvider,
  type PhotoResult,
} from '@daymark/core';
import type { User } from '@daymark/db';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import type { Fetcher } from './webhooks';

type Env = { Variables: { user: User } };

export type PhotoKeys = { unsplash?: string | undefined; pexels?: string | undefined };

export const PHOTO_PROVIDERS: Record<PhotoProvider, { name: string; home: string }> = {
  unsplash: { name: 'Unsplash', home: 'https://unsplash.com' },
  pexels: { name: 'Pexels', home: 'https://www.pexels.com' },
};

const PER_PAGE = 24;

/** The providers this server has keys for, in the order the editor offers them. */
export const photoProviders = (keys: PhotoKeys): PhotoProvider[] =>
  (['unsplash', 'pexels'] as const).filter((p) => !!keys[p]);

/** Unsplash asks for these on every link back to it. */
const referral = (url: string) => {
  const u = new URL(url);
  u.searchParams.set('utm_source', 'daymark');
  u.searchParams.set('utm_medium', 'referral');
  return u.href;
};
const sized = (url: string, params: Record<string, string>) => {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.href;
};

const UnsplashSearch = z.object({
  total_pages: z.number(),
  results: z.array(
    z.object({
      id: z.string(),
      width: z.number(),
      height: z.number(),
      alt_description: z.string().nullish(),
      description: z.string().nullish(),
      urls: z.object({ raw: z.string(), small: z.string() }),
      links: z.object({ html: z.string() }),
      user: z.object({ name: z.string(), links: z.object({ html: z.string() }) }),
    }),
  ),
});

const PexelsSearch = z.object({
  total_results: z.number(),
  photos: z.array(
    z.object({
      id: z.number(),
      width: z.number(),
      height: z.number(),
      url: z.string(),
      alt: z.string().nullish(),
      photographer: z.string(),
      photographer_url: z.string(),
      src: z.object({ original: z.string(), medium: z.string() }),
    }),
  ),
});

/** A result only when its addresses are https and its credit is whole; anything else is dropped. */
function checked(result: PhotoResult): PhotoResult[] {
  const ok =
    ImageUrlSchema.safeParse(result.url).success &&
    ImageUrlSchema.safeParse(result.thumb).success &&
    ImageCreditSchema.safeParse(result.credit).success;
  return ok ? [result] : [];
}

export async function searchPhotos(
  fetcher: Fetcher,
  keys: PhotoKeys,
  provider: PhotoProvider,
  query: string,
  page: number,
): Promise<{ results: PhotoResult[]; pages: number }> {
  const key = keys[provider];
  if (!key) throw new HTTPException(404, { message: 'Not found' });
  const name = PHOTO_PROVIDERS[provider].name;
  const fail = () => new HTTPException(502, { message: `${name} didn’t answer. Try again later.` });
  let res: Response;
  try {
    if (provider === 'unsplash') {
      const url = new URL('https://api.unsplash.com/search/photos');
      url.search = new URLSearchParams({
        query,
        page: String(page),
        per_page: String(PER_PAGE),
        content_filter: 'high',
      }).toString();
      res = await fetcher(
        new Request(url, {
          headers: { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' },
          signal: AbortSignal.timeout(10_000),
        }),
      );
    } else {
      const url = new URL('https://api.pexels.com/v1/search');
      url.search = new URLSearchParams({
        query,
        page: String(page),
        per_page: String(PER_PAGE),
      }).toString();
      res = await fetcher(
        new Request(url, { headers: { Authorization: key }, signal: AbortSignal.timeout(10_000) }),
      );
    }
  } catch {
    throw fail();
  }
  if (res.status === 429 || res.status === 403) {
    throw new HTTPException(503, {
      message: `${name} has had enough searches for now. Try again in an hour.`,
    });
  }
  if (!res.ok) throw fail();
  const json: unknown = await res.json().catch(() => null);
  if (provider === 'unsplash') {
    const parsed = UnsplashSearch.safeParse(json);
    if (!parsed.success) throw fail();
    return {
      pages: parsed.data.total_pages,
      results: parsed.data.results.flatMap((p) =>
        checked({
          id: p.id,
          provider,
          thumb: p.urls.small,
          url: sized(p.urls.raw, { w: '2400', q: '80', fm: 'jpg', fit: 'max' }),
          width: p.width,
          height: p.height,
          alt: (p.alt_description ?? p.description ?? '').slice(0, 200),
          credit: {
            provider,
            name: p.user.name.slice(0, 100),
            url: referral(p.user.links.html),
            photoUrl: referral(p.links.html),
          },
        }),
      ),
    };
  }
  const parsed = PexelsSearch.safeParse(json);
  if (!parsed.success) throw fail();
  return {
    pages: Math.ceil(parsed.data.total_results / PER_PAGE),
    results: parsed.data.photos.flatMap((p) =>
      checked({
        id: String(p.id),
        provider,
        thumb: p.src.medium,
        url: sized(p.src.original, { auto: 'compress', cs: 'tinysrgb', w: '2400' }),
        width: p.width,
        height: p.height,
        alt: (p.alt ?? '').slice(0, 200),
        credit: {
          provider,
          name: p.photographer.slice(0, 100),
          url: p.photographer_url,
          photoUrl: p.url,
        },
      }),
    ),
  };
}

const SearchQuery = z.object({
  provider: z.enum(['unsplash', 'pexels']),
  q: z.string().trim().min(1, 'Type what to search for').max(100),
  page: z.coerce.number().int().min(1).max(50).default(1),
});

export function photoApi({ keys, fetcher }: { keys: PhotoKeys; fetcher: Fetcher }) {
  const api = new Hono<Env>();
  api.get('/photos/search', async (c) => {
    const parsed = SearchQuery.safeParse(c.req.query());
    if (!parsed.success) {
      throw new HTTPException(400, { message: parsed.error.issues[0]?.message ?? 'Not valid' });
    }
    const { provider, q, page } = parsed.data;
    const found = await searchPhotos(fetcher, keys, provider, q, page);
    c.header('Cache-Control', 'private, max-age=300');
    return c.json({ ...found, page });
  });
  // Unsplash counts a download when a photograph is chosen, and asks that every app tells it so.
  api.post('/photos/unsplash/:id/download', async (c) => {
    const key = keys.unsplash;
    const id = c.req.param('id');
    if (!key || !/^[A-Za-z0-9_-]{1,64}$/.test(id))
      throw new HTTPException(404, { message: 'Not found' });
    try {
      const res = await fetcher(
        new Request(`https://api.unsplash.com/photos/${id}/download`, {
          headers: { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' },
          signal: AbortSignal.timeout(10_000),
        }),
      );
      await res.body?.cancel();
    } catch {
      // Counting is Unsplash's bookkeeping; the photograph is added either way.
    }
    return c.body(null, 204);
  });
  return api;
}

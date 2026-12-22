// Rate limits on the JSON API (M42), beside the narrower ones routes keep for themselves (a deck's
// password, greetings, guests' photos, reminders, MCP) and Better Auth's on signing in. A fixed
// window per person or address, in memory: one server's, or on Workers the one Durable Object's.
import type { Context } from 'hono';

type Rule = {
  /** What the rule is called in a key; one window per rule and person. */
  name: string;
  method?: string;
  path: RegExp;
  limit: number;
  windowMs: number;
};

const MINUTE = 60_000;

/** A fixed window per key, in memory: true while a key has asked no more than `limit` times. */
export function limiter(limit: number, windowMs: number) {
  const windows = new Map<string, { start: number; count: number }>();
  return (key: string, now: number): boolean => {
    const w = windows.get(key);
    if (!w || now - w.start >= windowMs) {
      // Keep the map small by forgetting finished windows, never live ones: clearing them all
      // would let a spray of new addresses reset everyone's count (M42).
      if (windows.size > 10_000) {
        for (const [k, v] of windows) if (now - v.start >= windowMs) windows.delete(k);
        // A bound on memory all the same.
        if (windows.size > 100_000) windows.clear();
      }
      windows.set(key, { start: now, count: 1 });
      return true;
    }
    w.count += 1;
    return w.count <= limit;
  };
}

/** Per signed-in person or token, after they are known. */
export const PERSON_RULES: readonly Rule[] = [
  // Uploads and imports: each is work for the server and room in storage.
  {
    name: 'upload',
    method: 'POST',
    path: /^\/api\/(images|library|videos|decks\/import|import\/read)$/,
    limit: 60,
    windowMs: 10 * MINUTE,
  },
  // Calls Daymark makes elsewhere on someone's behalf.
  {
    name: 'webhook-test',
    method: 'POST',
    path: /^\/api\/decks\/[^/]+\/webhook\/test$/,
    limit: 10,
    windowMs: MINUTE,
  },
  { name: 'photo-search', path: /^\/api\/photos(\/|$)/, limit: 60, windowMs: MINUTE },
  { name: 'report', method: 'POST', path: /^\/api\/reports$/, limit: 10, windowMs: 60 * MINUTE },
  {
    name: 'invite',
    method: 'POST',
    path: /^\/api\/(admin\/invites|decks\/[^/]+\/invites)$/,
    limit: 30,
    windowMs: 60 * MINUTE,
  },
  { name: 'join', method: 'POST', path: /^\/api\/join\//, limit: 20, windowMs: 15 * MINUTE },
  { name: 'token', method: 'POST', path: /^\/api\/tokens$/, limit: 20, windowMs: 60 * MINUTE },
  // Codes for signing in to the Android app (M49).
  {
    name: 'app-authorize',
    method: 'POST',
    path: /^\/api\/app\/authorize$/,
    limit: 30,
    windowMs: 15 * MINUTE,
  },
  // Everything else together: far more than a person clicking, far less than a script.
  { name: 'api', path: /^\/api\//, limit: 600, windowMs: MINUTE },
];

/** Per address, before anyone is known: links opened by visitors and everything else. */
export const ADDRESS_RULES: readonly Rule[] = [
  // Opening and accepting an invitation; behind a proxy without DAYMARK_TRUST_PROXY every visitor
  // shares one address, so this leaves room for a few people at once.
  { name: 'invite-link', path: /^\/api\/invites\//, limit: 120, windowMs: 15 * MINUTE },
  // Swapping a code for the Android app's token (M49): a code is 192 random bits, so this only
  // keeps a script from asking all day.
  {
    name: 'app-token',
    method: 'POST',
    path: /^\/api\/app\/token$/,
    limit: 60,
    windowMs: 15 * MINUTE,
  },
  { name: 'api', path: /^\/api\//, limit: 1200, windowMs: MINUTE },
];

/**
 * Checks a request against every rule that matches it. Each counts, so a narrow rule never
 * frees a request from the general one. `null` when it may go on, else the seconds to wait.
 */
export function rateLimits(rules: readonly Rule[]) {
  const windows = rules.map((rule) => ({ rule, allowed: limiter(rule.limit, rule.windowMs) }));
  return (key: string, method: string, path: string, now: number): number | null => {
    for (const { rule, allowed } of windows) {
      if (rule.method && rule.method !== method) continue;
      if (!rule.path.test(path)) continue;
      if (!allowed(`${rule.name}:${key}`, now)) return Math.ceil(rule.windowMs / 1000);
    }
    return null;
  };
}

/** The answer past a limit. */
export function tooMany(c: Context, seconds: number) {
  c.header('Retry-After', String(seconds));
  return c.json({ error: 'Too many requests. Wait a little and try again.' }, 429);
}

// Moderation and quotas (M38): reports by people signed in, the admins' queue and what they do
// about a report, the owners' mail when something of theirs is hidden, the admins' daily summary
// and the quotas uploads and new decks are checked against.
import {
  REPORT_REASONS,
  ReportActionSchema,
  ReportCreateSchema,
  ReportSummarySchema,
  NO_QUOTAS,
  guestBookOpen,
  hasQuotas,
  opensToVisitors,
  quotaProblem,
  quotasFor,
  uploadUsage,
  type Deck,
  type QuotaStatus,
  type ReportReason,
  type Usage,
} from '@daymark/core';
import {
  forgetLostSubscribers,
  addReport,
  decksMadeBy,
  deckById,
  deckRole,
  findDeckByRef,
  getSettings,
  getUser,
  unlockedOf,
  guestPostById,
  hasReported,
  hideGuestPost,
  heldDecks,
  holdDeck,
  listMembers,
  listUsers,
  markSummarySent,
  newReports,
  openReasons,
  releaseDeck,
  reportableGreeting,
  reportQueue,
  reportSummaryOn,
  resolveReports,
  setReportSummary,
  summaryReaders,
  type Db,
  type User,
} from '@daymark/db';
import type { ObjectStore } from '@daymark/storage';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';

import type { AttemptLimiter } from './access';
import { isLastAdmin, serially, type Auth } from './auth';
import type { Mail, Mailer } from './mail';
import { openMoments } from './guestbook';
import { uploadFolder } from './media';

type Env = { Variables: { user: User } };
type Body = <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;

const notFound = () => new HTTPException(404, { message: 'Not found' });

/**
 * The deck a visitor may report: one that opens to visitors by link or password
 * (`findDeckByRef` already leaves out a disabled maker's). Anything else answers like a missing deck.
 */
function reportableDeck(db: Db, ref: string): Deck | null {
  const found = findDeckByRef(db, ref);
  const deck = found?.deck;
  if (!deck || !opensToVisitors(deck) || deck.access === 'private') return null;
  return deck;
}

/**
 * The greeting a visitor may report (M32): an approved one, in an open guest book on a deck they
 * may report. Anything else answers like a missing greeting.
 */
function reportableGuestGreeting(db: Db, id: string, t: number, passes: GatePass) {
  const greeting = reportableGreeting(db, id);
  const owner = greeting && deckById(db, greeting.deckId);
  const deck = owner && reportableDeck(db, owner.slug ?? owner.id);
  if (!greeting || !deck || !guestBookOpen(deck, getSettings(db))) return null;
  // A password deck's greetings are behind its gate, like the deck (M46).
  if (!passes(deck)) return null;
  // Only a greeting the deck page shows: on a moment that isn't covered or hidden, by a writer
  // whose account isn't disabled.
  if (!openMoments(db, deck, t).includes(greeting.eventId)) return null;
  const post = guestPostById(db, id);
  if (!post || getUser(db, post.author.id)?.disabled) return null;
  return { deck, post };
}

/** Whether this request has passed a deck's password gate (or the deck has none), as a page does. */
export type GatePass = (deck: Deck) => boolean;

/** `/api/reports`: a signed-in person's report of a deck or a greeting (never a token: tokens.ts). */
export function reportApi({
  db,
  body,
  now,
  passes,
}: {
  db: Db;
  body: Body;
  now: () => number;
  passes: (c: Context<Env>) => GatePass;
}) {
  const api = new Hono<Env>();

  // What the report form shows: the deck's name, and whether this person reported it already.
  api.get('/reports/deck/:ref', (c) => {
    const deck = reportableDeck(db, c.req.param('ref'));
    if (!deck) throw notFound();
    const me = c.get('user').id;
    return c.json({
      name: deck.name,
      ref: deck.slug ?? deck.id,
      member: deckRole(db, me, deck.id) !== null,
      reported: hasReported(db, 'deck', deck.id, me),
    });
  });

  // A greeting's report form (M32): the greeting's words and writer, and its deck's name.
  api.get('/reports/greeting/:id', (c) => {
    const found = reportableGuestGreeting(db, c.req.param('id'), now(), passes(c));
    if (!found) throw notFound();
    const me = c.get('user').id;
    return c.json({
      name: found.deck.name,
      ref: found.deck.slug ?? found.deck.id,
      member: deckRole(db, me, found.deck.id) !== null,
      reported: hasReported(db, 'greeting', found.post.id, me),
      greeting: { text: found.post.text, name: found.post.author.name },
    });
  });

  api.post('/reports', async (c) => {
    const input = await body(c, ReportCreateSchema);
    if (input.kind === 'greeting') return reportGreeting(c, input);
    // Guests' photographs (M33) come with their milestone.
    if (input.kind !== 'deck') {
      throw new HTTPException(400, {
        message: 'Only decks and greetings can be reported here yet',
      });
    }
    const deck = reportableDeck(db, input.target);
    if (!deck) throw notFound();
    const me = c.get('user').id;
    if (deckRole(db, me, deck.id) !== null) {
      return c.json(
        { error: 'You’re a member of this deck: change it in Daymark instead', code: 'member' },
        409,
      );
    }
    const added = addReport(db, {
      kind: 'deck',
      targetId: deck.id,
      deckId: deck.id,
      reporterId: me,
      reason: input.reason,
      note: input.note,
      at: new Date(now()),
    });
    if (added === 'duplicate') {
      return c.json({ error: 'You reported this deck already', code: 'reported' }, 409);
    }
    return c.body(null, 201);
  });

  // Members approve and hide greetings in the editor; only visitors report them.
  const reportGreeting = (c: Context<Env>, input: z.infer<typeof ReportCreateSchema>) => {
    const found = reportableGuestGreeting(db, input.target, now(), passes(c));
    if (!found) throw notFound();
    const me = c.get('user').id;
    if (deckRole(db, me, found.deck.id) !== null) {
      return c.json(
        { error: 'You’re a member of this deck: hide it in the editor instead', code: 'member' },
        409,
      );
    }
    const added = addReport(db, {
      kind: 'greeting',
      targetId: found.post.id,
      deckId: found.deck.id,
      reporterId: me,
      reason: input.reason,
      note: input.note,
      at: new Date(now()),
    });
    if (added === 'duplicate') {
      return c.json({ error: 'You reported this greeting already', code: 'reported' }, 409);
    }
    return c.body(null, 201);
  };
  return api;
}

const reasonWords = (reasons: readonly ReportReason[]) =>
  reasons.map((r) => REPORT_REASONS[r]).join(', ') || 'reports';

/**
 * Tells a deck's owners what an admin did, by mail when there is mail; never who reported it.
 * A failed mail is logged: the action itself has happened.
 */
async function tellOwners(
  db: Db,
  mailer: Mailer | null,
  baseUrl: URL,
  deck: Pick<Deck, 'id' | 'name'>,
  what: 'unlisted' | 'disabled' | 'released',
  reasons: readonly ReportReason[],
): Promise<void> {
  if (!mailer) return;
  const owners = listMembers(db, deck.id).filter((m) => m.role === 'owner');
  const link = new URL(`/app/decks/${deck.id}`, baseUrl).href;
  const lines = {
    unlisted: [
      `An admin of Daymark on ${baseUrl.host} took your deck “${deck.name}” out of search results after reports of: ${reasonWords(reasons)}.`,
      'Visitors with its link still open it, and you and its members see and edit it as before.',
    ],
    disabled: [
      `An admin of Daymark on ${baseUrl.host} disabled your deck “${deck.name}” for visitors after reports of: ${reasonWords(reasons)}.`,
      'You and its members still see and edit it in Daymark. Ask an admin to show it again.',
    ],
    released: [
      `An admin of Daymark on ${baseUrl.host} lifted the hold on your deck “${deck.name}”: it is shared as you set it again.`,
    ],
  }[what];
  const subject =
    what === 'released'
      ? `“${deck.name}” is shared again`
      : `An admin ${what === 'unlisted' ? 'took “' + deck.name + '” out of search results' : 'disabled “' + deck.name + '”'}`;
  await Promise.all(
    owners.map((owner) => {
      const mail: Mail = {
        to: owner.email,
        subject,
        text: [`Hello ${owner.name},`, '', ...lines, '', link].join('\n'),
      };
      return mailer.send(mail).catch((error: unknown) => {
        // A mail error may name the address: say only what kind it was.
        console.error(`Couldn’t tell an owner about a held deck: ${safeKind(error)}`);
      });
    }),
  );
}

/** Admins' moderation routes, under `/api/admin`: everyone else gets 404. */
export function moderationApi({
  db,
  auth,
  baseUrl,
  mailer,
  body,
  now,
}: {
  db: Db;
  auth: Auth;
  baseUrl: URL;
  mailer: Mailer | null;
  body: Body;
  now: () => number;
}) {
  const api = new Hono<Env>();
  api.use('*', async (c, next) => {
    if (c.get('user').role !== 'admin') throw notFound();
    await next();
  });
  // Disabling an account may remove an admin: one at a time, as in People.
  const oneAtATime = serially();

  api.get('/reports', (c) =>
    c.json({
      open: reportQueue(db, getSettings(db).discoverableDecks),
      held: heldDecks(db),
      summary: reportSummaryOn(db, c.get('user').id),
      mail: !!mailer,
    }),
  );

  api.put('/reports/summary', async (c) => {
    const { on } = await body(c, ReportSummarySchema);
    setReportSummary(db, c.get('user').id, on, new Date(now()));
    return c.json({ summary: reportSummaryOn(db, c.get('user').id) });
  });

  // A reported greeting (M32): dismiss the reports, hide it, or disable its writer's account.
  api.post('/reports/greeting/:target', async (c) => {
    const { action } = await body(c, ReportActionSchema);
    const id = c.req.param('target');
    const me = c.get('user');
    const at = new Date(now());
    if (action === 'dismiss') {
      resolveReports(db, 'greeting', id, 'dismissed', me.id, at);
      return c.body(null, 204);
    }
    if (action !== 'hide' && action !== 'ban') {
      throw new HTTPException(400, { message: 'A greeting can be hidden or its writer disabled' });
    }
    if (openReasons(db, 'greeting', id).length === 0) {
      return c.json({ error: 'These reports were dealt with already', code: 'resolved' }, 409);
    }
    const post = guestPostById(db, id);
    if (!post) throw notFound();
    if (action === 'ban') {
      const writer = post.author.id;
      if (writer === me.id) {
        throw new HTTPException(400, { message: 'Ask another admin to do this to your account' });
      }
      await oneAtATime(async () => {
        if (isLastAdmin(db, writer)) {
          const res = Response.json(
            { error: 'Daymark needs at least one admin', code: 'last-admin' },
            { status: 409 },
          );
          throw new HTTPException(409, { res });
        }
        await auth.api.banUser({ headers: c.req.raw.headers, body: { userId: writer } });
      });
      forgetLostSubscribers(db);
    }
    // Disabling the writer hides their greeting too: a banned account's words stay up otherwise.
    hideGuestPost(db, id, me.id, at);
    resolveReports(db, 'greeting', id, 'actioned', me.id, at);
    return c.body(null, 204);
  });

  api.post('/reports/:kind/:target', async (c) => {
    const { action } = await body(c, ReportActionSchema);
    if (c.req.param('kind') !== 'deck') throw notFound();
    if (action === 'hide') throw new HTTPException(400, { message: 'Only a greeting is hidden' });
    const deck = deckById(db, c.req.param('target'));
    if (!deck) throw notFound();
    const me = c.get('user');
    const at = new Date(now());
    const reasons = openReasons(db, 'deck', deck.id);
    // Another admin (or another tab) dealt with them already: don't act, or mail owners, twice.
    if (action !== 'dismiss' && reasons.length === 0) {
      return c.json({ error: 'These reports were dealt with already', code: 'resolved' }, 409);
    }
    if (action === 'dismiss') {
      resolveReports(db, 'deck', deck.id, 'dismissed', me.id, at);
      return c.body(null, 204);
    }
    if (action === 'ban') {
      const maker = getUser(db, listMembers(db, deck.id).find((m) => m.maker)?.id ?? '');
      if (!maker) throw notFound();
      if (maker.id === me.id) {
        throw new HTTPException(400, { message: 'Ask another admin to do this to your account' });
      }
      await oneAtATime(async () => {
        if (isLastAdmin(db, maker.id)) {
          const res = Response.json(
            { error: 'Daymark needs at least one admin', code: 'last-admin' },
            { status: 409 },
          );
          throw new HTTPException(409, { res });
        }
        await auth.api.banUser({ headers: c.req.raw.headers, body: { userId: maker.id } });
      });
      forgetLostSubscribers(db);
      resolveReports(db, 'deck', deck.id, 'actioned', me.id, at);
      return c.body(null, 204);
    }
    const hold = action === 'unlist' ? 'unlisted' : 'disabled';
    holdDeck(db, deck.id, hold, reasons, at);
    forgetLostSubscribers(db);
    resolveReports(db, 'deck', deck.id, 'actioned', me.id, at);
    await tellOwners(db, mailer, baseUrl, deck, hold, reasons);
    return c.body(null, 204);
  });

  // Lifts an admin's hold: a disabled deck is enabled again if it was before the hold.
  api.post('/held/:deck/release', async (c) => {
    const deck = deckById(db, c.req.param('deck'));
    if (!deck) throw notFound();
    const was = releaseDeck(db, deck.id, new Date(now()));
    if (!was) throw notFound();
    await tellOwners(db, mailer, baseUrl, deck, 'released', was.reasons);
    return c.body(null, 204);
  });

  return api;
}

type Adding = Parameters<typeof quotaProblem>[2];

/**
 * New decks a person may make in an hour, counted for everyone but admins whatever the limits: far
 * more than anyone makes by hand, and a stop for a script that makes and deletes them all day.
 */
export const NEW_DECKS_AN_HOUR = 30;

/**
 * Quotas (M38): what a person keeps, measured from their upload folder and the decks they made,
 * and a check before anything is added. Admins have no limits.
 */
export function quotaGuard(db: Db, store: ObjectStore | null, newDecks: AttemptLimiter) {
  const usage = async (userId: string): Promise<Usage> => {
    const files = store ? await store.sizes(uploadFolder(userId)) : [];
    return { ...uploadUsage(files), decks: decksMadeBy(db, userId) };
  };
  // Asked of the account itself: a token, the Android app's included, acts as an ordinary person,
  // and an admin's photographs from the phone have no limit either.
  const isAdmin = (user: User) => getUser(db, user.id)?.role === 'admin';
  const limited = (user: User) => hasQuotas(getSettings(db).quotas) && !isAdmin(user);
  // The unlock (M52), where it is sold, gives its room and decks in place of the usual.
  const quotasOf = (user: User) => quotasFor(getSettings(db), unlockedOf(db, user.id));
  /** The limits alone: what a person keeps against what they may. */
  const checkRoom = async (user: User, adding: Adding): Promise<void> => {
    if (!limited(user)) return;
    const quotas = quotasOf(user);
    // Counting decks needs no listing of files.
    const needsFiles =
      adding.bytes !== undefined ||
      (adding.photo && quotas.photos !== null) ||
      (adding.video && quotas.videos !== null);
    const current: Usage = needsFiles
      ? await usage(user.id)
      : { bytes: 0, photos: 0, videos: 0, decks: decksMadeBy(db, user.id) };
    // A count over its limit is 403; only room for the bytes is 413.
    const counts = { ...adding };
    delete counts.bytes;
    const counted = quotaProblem(quotas, current, counts);
    const problem = counted ?? quotaProblem(quotas, current, adding);
    if (!problem) return;
    const status = counted ? 403 : 413;
    const res = Response.json({ error: problem, code: 'quota' }, { status });
    throw new HTTPException(status, { res });
  };
  return {
    usage,
    /** A person's usage and limits, for their account; an admin has none. */
    async status(user: User): Promise<QuotaStatus> {
      const quotas = isAdmin(user) ? NO_QUOTAS : quotasOf(user);
      return { usage: await usage(user.id), quotas };
    },
    /** Refuses with 413 (storage), 403 (a count) or 429 (new decks too fast), and the words why. */
    async check(user: User, adding: Adding): Promise<void> {
      await checkRoom(user, adding);
      // Counted after the room, so a deck there is no room for costs no try.
      if (!adding.deck || isAdmin(user)) return;
      if (await newDecks.take(user.id)) {
        // Counting takes a moment, in which others asked for at the same time may have been made.
        await checkRoom(user, adding);
        return;
      }
      const error = `You have made ${String(NEW_DECKS_AN_HOUR)} decks within an hour, which is the most at once. Try again in a while.`;
      const headers = { 'Retry-After': '3600' };
      const res = Response.json({ error, code: 'new-decks' }, { status: 429, headers });
      throw new HTTPException(429, { res });
    },
  };
}

export type QuotaGuard = ReturnType<typeof quotaGuard>;

/** `/api/account/usage` and `/api/admin/usage`: what people keep, for their account and People. */
export function usageApi(db: Db, quotas: QuotaGuard) {
  const api = new Hono<Env>();
  api.get('/account/usage', async (c) => c.json(await quotas.status(c.get('user'))));
  api.get('/admin/usage', async (c) => {
    if (c.get('user').role !== 'admin') throw notFound();
    const people = listUsers(db);
    const entries = await Promise.all(
      people.map(async (p) => [p.id, await quotas.usage(p.id)] as const),
    );
    return c.json({ quotas: getSettings(db).quotas, usage: Object.fromEntries(entries) });
  });
  return api;
}

/** At most one summary a day for each admin who asked for it. */
const DAY = 24 * 3600 * 1000;

/** When the next summary may be due: a day after the earliest admin's last one. */
export function nextSummaryAt(db: Db): number | null {
  const readers = summaryReaders(db);
  if (readers.length === 0) return null;
  return Math.min(...readers.map((r) => r.since.getTime() + DAY));
}

/**
 * Mails each admin who asked for it the reports filed since their last summary, at most once a
 * day and only when there are new ones. Says which decks and why, with a link to the queue:
 * never a moment of the deck, a note or who reported it.
 */
export async function sendReportSummaries({
  db,
  mailer,
  baseUrl,
  now,
}: {
  db: Db;
  mailer: Mailer | null;
  baseUrl: URL;
  now: number;
}): Promise<number> {
  if (!mailer) return 0;
  let sent = 0;
  const to = new Date(now);
  for (const reader of summaryReaders(db)) {
    if (reader.since.getTime() + DAY > now) continue;
    const decks = newReports(db, reader.since, to);
    // Nothing new: the day starts again, so a quiet day sends nothing and wakes nobody.
    if (decks.length === 0) {
      markSummarySent(db, reader.id, to);
      continue;
    }
    const total = decks.reduce(
      (n, d) => n + Object.values(d.reasons).reduce((a, b) => a + b, 0),
      0,
    );
    const mail: Mail = {
      to: reader.email,
      subject: `${String(total)} new ${total === 1 ? 'report' : 'reports'} on Daymark`,
      text: [
        `Hello ${reader.name},`,
        '',
        `People reported ${decks.length === 1 ? 'a deck' : `${String(decks.length)} decks`} on Daymark on ${baseUrl.host} since your last summary:`,
        '',
        ...decks.map(
          (d) =>
            `- “${d.name}”: ${Object.entries(d.reasons)
              .map(([r, n]) => `${REPORT_REASONS[r as ReportReason]} (${String(n)})`)
              .join(', ')}`,
        ),
        '',
        `Review them in Settings: ${new URL('/app/settings/reports', baseUrl).href}`,
        '',
        'You get this because you asked for a daily summary there; switch it off in the same place.',
      ].join('\n'),
      headers: { 'Auto-Submitted': 'auto-generated' },
    };
    // The mark moves first, so a summary goes at most once, as reminders do.
    markSummarySent(db, reader.id, to);
    try {
      await mailer.send(mail);
      sent++;
    } catch (error) {
      console.error(`Couldn’t send a report summary: ${safeKind(error)}`);
    }
  }
  return sent;
}

/** Deck PATCH: what an admin holds, its owners can't switch back. */
export function heldChange(
  deck: Pick<Deck, 'moderation'>,
  patch: { enabled?: boolean | undefined; discoverable?: boolean | undefined },
): string | null {
  if (!deck.moderation) return null;
  if (patch.discoverable === true) {
    return 'An admin took this deck out of search results; ask an admin to lift it';
  }
  if (patch.enabled === true && deck.moderation.action === 'disabled') {
    return 'An admin disabled this deck for visitors; ask an admin to show it again';
  }
  return null;
}

const safeKind = (error: unknown) => (error instanceof Error ? error.name : 'error');

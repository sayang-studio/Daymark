// Backups for admins (M54): how the last one went, one now, and on Cloudflare going back to an
// earlier time. Node and the Worker each hand in a BackupControl; without one, there is none.
import type { User } from '@daymark/db';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

type Env = { Variables: { user: User } };
type Body = <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;

/** One backup's outcome, as admins see it. */
export type BackupRecord = {
  at: number;
  ok: boolean;
  error?: string;
  /** The database copy's size in bytes. */
  databaseBytes?: number;
  /** Photographs the backup holds, those copied this time, and those put back. */
  photographs?: number;
  copied?: number;
  restored?: number;
  /** Photographs still to copy, which the next run, soon after, goes on with. */
  pending?: number;
};

/** The last going back to an earlier time: when it was done and to when. */
export type RestoreRecord = { madeAt: number; to: number };

export type BackupStatus = {
  /** `none` when this Daymark makes no backups of its own. */
  kind: 'cloudflare' | 'node' | 'none';
  last: BackupRecord | null;
  /** When the last backup that worked ran. */
  lastGood: number | null;
  /** How many days of backups are kept; how far back a restore may go, or `null` for none. */
  keepDays: number | null;
  restoreDays: number | null;
  running: boolean;
  /** The last going back, which can be undone, or `null`. */
  lastRestore: RestoreRecord | null;
};

export type BackupControl = {
  kind: 'cloudflare' | 'node';
  keepDays: number;
  /** Days a restore to an earlier time can go back, or `null` where there is no such restore. */
  restoreDays: number | null;
  /** Makes one backup; throws when it fails. */
  perform: () => Promise<Omit<BackupRecord, 'at' | 'ok'>>;
  load: () => Promise<{ last: BackupRecord | null; lastGood: number | null }>;
  save: (state: { last: BackupRecord; lastGood: number | null }) => Promise<void>;
  /** Brings the whole database back to how it was at `at`; answers before it happens. */
  restore: ((at: number) => Promise<void>) | null;
  /** Undoes the last going back; `false` when there is none to undo. */
  undo: (() => Promise<boolean>) | null;
  lastRestore: () => Promise<RestoreRecord | null>;
  now: () => number;
};

export type Backups = {
  status: () => Promise<BackupStatus>;
  /** Runs a backup, or waits for the one already running; records how it went. */
  run: () => Promise<BackupRecord>;
  control: BackupControl | null;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Wraps a control so a backup runs one at a time and every outcome is recorded. */
export function backups(control: BackupControl | null): Backups {
  let running: Promise<BackupRecord> | null = null;
  let startedAt = 0;
  // A run that never ends (a stalled request) mustn't stop every backup after it.
  const STALE = 15 * 60_000;
  return {
    control,
    async status() {
      if (!control) {
        return {
          kind: 'none',
          last: null,
          lastGood: null,
          keepDays: null,
          restoreDays: null,
          running: false,
          lastRestore: null,
        };
      }
      const { last, lastGood } = await control.load();
      return {
        kind: control.kind,
        last,
        lastGood,
        keepDays: control.keepDays,
        restoreDays: control.restoreDays,
        running: running !== null,
        lastRestore: await control.lastRestore(),
      };
    },
    run() {
      if (!control) return Promise.reject(new Error('This Daymark makes no backups.'));
      if (running && control.now() - startedAt > STALE) running = null;
      startedAt = running ? startedAt : control.now();
      running ??= (async () => {
        const at = control.now();
        const { lastGood } = await control.load();
        let last: BackupRecord;
        try {
          last = { at, ok: true, ...(await control.perform()) };
        } catch (error) {
          last = { at, ok: false, error: messageOf(error) };
        }
        await control.save({ last, lastGood: last.ok ? at : lastGood });
        return last;
      })().finally(() => {
        running = null;
      });
      return running;
    },
  };
}

const RestoreSchema = z.object({
  at: z.iso.datetime({ offset: true }),
  /** Typed by the admin, so a stray click restores nothing. */
  confirm: z.literal('restore', { error: 'Type restore to go back.' }),
});

/** `/api/admin/backups`: admins only. */
export function backupApi({
  backups,
  body,
  joinedAt,
}: {
  backups: Backups;
  body: Body;
  /** When an account was made: going back before it would lock that admin out. */
  joinedAt: (userId: string) => number | null;
}) {
  const api = new Hono<Env>();
  api.use('*', async (c, next) => {
    if (c.get('user').role !== 'admin') throw new HTTPException(404, { message: 'Not found' });
    await next();
  });
  api.get('/backups', async (c) => c.json(await backups.status()));
  api.post('/backups', async (c) => {
    if (!backups.control)
      throw new HTTPException(409, { message: 'This Daymark makes no backups.' });
    const record = await backups.run();
    return c.json(record, record.ok ? 200 : 500);
  });
  api.post('/backups/restore', async (c) => {
    const control = backups.control;
    if (!control?.restore || control.restoreDays === null) {
      throw new HTTPException(409, { message: 'This Daymark can’t go back to an earlier time.' });
    }
    const { at } = await body(c, RestoreSchema);
    const when = Date.parse(at);
    const now = control.now();
    if (when > now - 60_000) {
      throw new HTTPException(400, { message: 'Choose a time at least a minute ago.' });
    }
    const joined = joinedAt(c.get('user').id);
    if (joined !== null && when < joined) {
      throw new HTTPException(400, {
        message: `Choose a time after your account was made (${new Date(joined).toISOString().slice(0, 16).replace('T', ' ')} UTC), or you couldn’t sign in afterwards.`,
      });
    }
    if (when < now - control.restoreDays * 86_400_000) {
      throw new HTTPException(400, {
        message: `Choose a time in the last ${String(control.restoreDays)} days.`,
      });
    }
    try {
      await control.restore(when);
    } catch (error) {
      // Local `cf-wrangler dev` has no point-in-time recovery; nor may an older storage back-end.
      throw new HTTPException(503, { message: `Couldn’t go back: ${messageOf(error)}` });
    }
    return c.json({ restoringTo: new Date(when).toISOString() }, 202);
  });
  api.post('/backups/undo', async (c) => {
    const control = backups.control;
    await body(c, RestoreSchema.pick({ confirm: true }));
    let undone: boolean;
    try {
      undone = (await control?.undo?.()) ?? false;
    } catch (error) {
      throw new HTTPException(503, { message: `Couldn’t undo it: ${messageOf(error)}` });
    }
    if (!undone) throw new HTTPException(409, { message: 'There is nothing to undo.' });
    return c.body(null, 202);
  });
  return api;
}

// Moderation and quotas (M38): what a report says, what an admin may do about one, and how much
// each person may keep. Shared by the server and the management app.
import { z } from 'zod';

import { IdSchema, ReportReasonSchema, SlugSchema, type Quotas, type ReportReason } from './schema';

/** The reasons as the report form and the admins' queue name them. */
export const REPORT_REASONS: Record<ReportReason, string> = {
  spam: 'Spam or a scam',
  abuse: 'Hateful, harassing or bullying',
  explicit: 'Sexual or violent',
  private: 'Someone’s private information',
  other: 'Something else',
};

/**
 * What can be reported: a deck now; a guest book's greeting (M32) and a guest's photograph (M33)
 * later. Every report also names the deck its item belongs to.
 */
export const ReportKindSchema = z.enum(['deck', 'greeting', 'photo']);

/** At most this many characters in a report's note. */
export const REPORT_NOTE_MAX = 500;

/** A signed-in person's report. `target` is the deck's id or short link for a deck. */
export const ReportCreateSchema = z
  .object({
    kind: ReportKindSchema,
    target: z.union([IdSchema, SlugSchema]),
    reason: ReportReasonSchema,
    note: z.string().trim().max(REPORT_NOTE_MAX).optional(),
  })
  .strict();

/**
 * What an admin does with the reports of one item: dismiss them, take a deck out of search
 * results, disable it for visitors, hide a greeting (M32), or disable the account of the person
 * who made the item.
 */
export const ReportActionSchema = z
  .object({ action: z.enum(['dismiss', 'unlist', 'disable', 'hide', 'ban']) })
  .strict();

/** An admin's own choice to get a daily mail of new reports. */
export const ReportSummarySchema = z.object({ on: z.boolean() }).strict();

export type ReportKind = z.infer<typeof ReportKindSchema>;
export type ReportCreate = z.infer<typeof ReportCreateSchema>;
export type ReportAction = z.infer<typeof ReportActionSchema>['action'];

/** One item in the admins' queue: every open report of it, grouped. */
export type ReportGroup = {
  kind: ReportKind;
  targetId: string;
  deck: {
    id: string;
    name: string;
    ref: string;
    access: 'private' | 'link' | 'password';
    enabled: boolean;
    /** Search engines may find it right now (M30). */
    inSearch: boolean;
    maker: { id: string; name: string; email: string; disabled: boolean; role: 'admin' | 'user' };
  };
  /**
   * A reported greeting (M32): its words and writer, and whether it shows now. `null` once its
   * writer or an owner deleted it.
   */
  greeting?: {
    text: string;
    status: 'pending' | 'approved' | 'hidden';
    author: { id: string; name: string; disabled: boolean; role: 'admin' | 'user' };
  } | null;
  /** How many people reported it, per reason. */
  reasons: Partial<Record<ReportReason, number>>;
  count: number;
  /** The notes people left, newest first; admins see who wrote each, owners never do. */
  notes: { reason: ReportReason; note: string; by: string; at: string }[];
  firstAt: string;
  lastAt: string;
};

/** A deck an admin holds (M38), for the queue's “Hidden by an admin”. */
export type HeldDeck = {
  id: string;
  name: string;
  ref: string;
  action: 'unlisted' | 'disabled';
  at: string;
  reasons: ReportReason[];
};

/** What a person keeps on the instance, measured against `Quotas`. */
export type Usage = { bytes: number; photos: number; videos: number; decks: number };

/** A person's usage with the instance's limits, for their account and for People. */
export type QuotaStatus = { usage: Usage; quotas: Quotas };

export const NO_QUOTAS: Quotas = { storageMb: null, decks: null, photos: null, videos: null };

const MB = 1024 * 1024;

/**
 * How to make room, wherever a limit shows. Uploads nothing shows any more are deleted a week
 * after they were made at the earliest (`sweepUploads` in the server), and count until then.
 */
export const MAKE_ROOM =
  'Delete photographs or decks you no longer need: their room comes back in about a week.';

/** Bytes as people read them: `412 MB`, `1.2 GB`, `640 KB`. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * MB) return `${(bytes / 1024 / MB).toFixed(1).replace(/\.0$/, '')} GB`;
  if (bytes >= MB) return `${String(Math.round(bytes / MB))} MB`;
  return `${String(Math.max(bytes > 0 ? 1 : 0, Math.round(bytes / 1024)))} KB`;
}

/** Whether any limit is set. */
export const hasQuotas = (q: Quotas) =>
  q.storageMb !== null || q.decks !== null || q.photos !== null || q.videos !== null;

/**
 * Why adding something would go over a person's limits, in words for them, or `null` when it
 * fits. `bytes` is what the new files take; a photograph, a video or a deck counts one.
 */
export function quotaProblem(
  quotas: Quotas,
  usage: Usage,
  adding: {
    bytes?: number;
    photo?: boolean;
    video?: boolean;
    deck?: boolean;
    /** What the bytes are, for the words; a video unless said otherwise when `video` is set. */
    file?: 'photo' | 'video';
  },
): string | null {
  if (adding.deck && quotas.decks !== null && usage.decks + 1 > quotas.decks) {
    return `You have ${String(usage.decks)} of ${String(quotas.decks)} decks. Delete one to make room.`;
  }
  if (adding.video && quotas.videos !== null && usage.videos + 1 > quotas.videos) {
    return `You have ${String(usage.videos)} of ${String(quotas.videos)} videos. ${MAKE_ROOM}`;
  }
  if (adding.photo && quotas.photos !== null && usage.photos + 1 > quotas.photos) {
    return `You have ${String(usage.photos)} of ${String(quotas.photos)} photographs. ${MAKE_ROOM}`;
  }
  if (adding.bytes !== undefined && quotas.storageMb !== null) {
    const limit = quotas.storageMb * MB;
    if (usage.bytes + adding.bytes > limit) {
      const left = Math.max(0, limit - usage.bytes);
      const what =
        (adding.file ?? (adding.video ? 'video' : 'photo')) === 'video'
          ? 'This video'
          : 'This photograph';
      return `${what} would go over your storage: ${formatBytes(left)} left of ${formatBytes(limit)}. ${MAKE_ROOM}`;
    }
  }
  return null;
}

/**
 * A person's uploads from the files in their folder (`uploads/<id>/<upload>/<size>.<ext>`): every
 * byte, and how many uploads are photographs and how many carry a video.
 */
export function uploadUsage(files: readonly { key: string; size: number }[]): Omit<Usage, 'decks'> {
  const uploads = new Map<string, boolean>();
  let bytes = 0;
  for (const { key, size } of files) {
    bytes += size;
    const upload = key.split('/').slice(0, 3).join('/');
    const video = /\.(mp4|webm)$/.test(key);
    uploads.set(upload, (uploads.get(upload) ?? false) || video);
  }
  let videos = 0;
  for (const video of uploads.values()) if (video) videos++;
  return { bytes, photos: uploads.size - videos, videos };
}

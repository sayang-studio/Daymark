// Reminders (M24): “a month”, “a week”, “a day” before a moment and “on the day”, each at a local
// time in the moment's own zone. Free of zod, so the presentation's browser code can use the
// labels. Takes `now` (or a stretch of time), like all countdown math.
import { isAllDay } from './calendar';
import type { MomentTime } from './next';
import { ITEM_REMINDER_MINUTES, programmeDay, type Programme } from './programme';
import { fillYears, nthTime, occurrence, type Repeat } from './recurrence';
import { zonedToInstant, type LocalDateTime } from './time';

export const REMINDER_OFFSETS = ['month', 'week', 'day', 'today'] as const;
export type ReminderOffset = (typeof REMINDER_OFFSETS)[number];

/** How the choices read on buttons, in the order they come. */
export const REMINDER_LABELS: Record<ReminderOffset, string> = {
  month: 'A month before',
  week: 'A week before',
  day: 'A day before',
  today: 'On the day',
};

/** The local time reminders go out at unless someone chooses another. */
export const DEFAULT_REMINDER_TIME = '09:00';
/** What a visitor's bell starts with ticked. */
export const DEFAULT_REMINDER_OFFSETS: readonly ReminderOffset[] = ['week', 'day'];

/** The parts of a moment a reminder needs. */
export type RemindedEvent = {
  id: string;
  localDateTime: LocalDateTime;
  timeZone: string;
  repeat?: Repeat | undefined;
  eyebrow?: string | undefined;
  headline: string;
  visible: boolean;
  programme?: Programme | undefined;
};

/** A programme item a reminder is about (M34). */
export type RemindedItem = { id: string; time: string; title: string; place: string };

/**
 * One reminder: which moment, which time of it, and when the reminder itself goes out. With an
 * `item`, it is about that item of the moment's day (M34), shortly before it starts.
 */
export type DueReminder = {
  moment: MomentTime;
  offset: ReminderOffset;
  instant: number;
  item?: RemindedItem;
};

const DAY = 86_400_000;
/** Further back than the longest offset (a month, 31 days) plus a day of zone difference. */
const LOOK_AHEAD = 33 * DAY;

const pad = (n: number) => String(n).padStart(2, '0');
const ITEM_LEAD = ITEM_REMINDER_MINUTES * 60_000;

/**
 * The reminders of a time of a moment's programme items that its owner marked (M34), for people
 * who chose “On the day”: each goes out a little before its item.
 */
function itemReminders(
  event: RemindedEvent,
  time: ReturnType<typeof occurrence>,
  offsets: readonly ReminderOffset[],
): { item: RemindedItem; instant: number; starts: number }[] {
  if (!event.programme || !offsets.includes('today')) return [];
  const marked = event.programme.items.filter((item) => item.remind);
  if (marked.length === 0) return [];
  const day = programmeDay(time.localDateTime.slice(0, 10), event.timeZone, {
    items: marked,
  });
  return day.items.map((item) => ({
    item: { id: item.id, time: item.time, title: item.title, place: item.place ?? '' },
    instant: item.instant - ITEM_LEAD,
    starts: item.instant,
  }));
}

/** A reminder due while the server was off longer than this isn't sent any more. */
export const REMINDER_CATCH_UP_MS = 12 * 3_600_000;

/** The calendar date `offset` before a `YYYY-MM-DD` date; a month back keeps the day if it can. */
export function reminderDate(date: string, offset: ReminderOffset): string {
  if (offset === 'today') return date;
  if (offset === 'month') return nthTime(`${date}T00:00`, 'month', -1).slice(0, 10);
  const [y, m, d] = date.split('-').map(Number);
  const back = offset === 'week' ? 7 : 1;
  const t = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) - back));
  return `${String(t.getUTCFullYear()).padStart(4, '0')}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

const momentAt = (event: RemindedEvent, time: ReturnType<typeof occurrence>): MomentTime => ({
  id: event.id,
  eyebrow: fillYears(event.eyebrow ?? '', time.years),
  headline: fillYears(event.headline, time.years),
  instant: time.instant,
  localDateTime: time.localDateTime,
  // Covered moments are left out before this (apps/server/src/reminders.ts), unless shown whole.
  covered: false,
  timeZone: event.timeZone,
});

/**
 * The reminders that fall after `from` and by `to`, in the order they go out. Hidden moments
 * have none.
 */
export function remindersBetween(
  events: readonly RemindedEvent[],
  offsets: readonly ReminderOffset[],
  at: string,
  from: number,
  to: number,
): DueReminder[] {
  const due: DueReminder[] = [];
  for (const event of events) {
    if (!event.visible || offsets.length === 0) continue;
    let time = occurrence(event, from);
    for (let guard = 0; guard < 400; guard++) {
      const moment = momentAt(event, time);
      for (const offset of offsets) {
        const local = `${reminderDate(time.localDateTime.slice(0, 10), offset)}T${at}`;
        const instant = zonedToInstant(local, event.timeZone);
        if (instant > from && instant <= to) due.push({ moment, offset, instant });
      }
      for (const { item, instant, starts } of itemReminders(event, time, offsets)) {
        // After a pause, an item that has already begun is no longer worth a “soon”.
        if (instant > from && instant <= to && starts > to) {
          due.push({ moment, offset: 'today', instant, item });
        }
      }
      if (time.until === null) break;
      time = occurrence(event, time.until);
      if (time.instant - LOOK_AHEAD > to) break;
    }
  }
  return due.sort((a, b) => a.instant - b.instant);
}

/** When the next reminder after `now` goes out, or `null` when none is left. */
export function nextReminder(
  events: readonly RemindedEvent[],
  offsets: readonly ReminderOffset[],
  at: string,
  now: number,
): number | null {
  let soonest: number | null = null;
  for (const event of events) {
    if (!event.visible || offsets.length === 0) continue;
    let time = occurrence(event, now);
    // A repeating moment has a reminder within its next two times; one that happens once, in its only one.
    for (let i = 0; i < 3; i++) {
      for (const offset of offsets) {
        const local = `${reminderDate(time.localDateTime.slice(0, 10), offset)}T${at}`;
        const instant = zonedToInstant(local, event.timeZone);
        if (instant > now && (soonest === null || instant < soonest)) soonest = instant;
      }
      for (const { instant } of itemReminders(event, time, offsets)) {
        if (instant > now && (soonest === null || instant < soonest)) soonest = instant;
      }
      if (time.until === null) break;
      time = occurrence(event, time.until);
    }
  }
  return soonest;
}

/** A moment a reminder may not name yet (M25's reveals) is “a surprise”. */
const SURPRISE = 'a surprise';

/** The reminder's first line: “A week until Mira turns 7”, “Today: Mira turns 7”. */
export function reminderTitle(headline: string, offset: ReminderOffset): string {
  switch (offset) {
    case 'month':
      return `A month until ${headline}`;
    case 'week':
      return `A week until ${headline}`;
    case 'day':
      return `Tomorrow: ${headline}`;
    case 'today':
      return `Today: ${headline}`;
  }
}

/** When a moment is, in words: “Sunday 14 February at 15:00”, or without a time for a whole day. */
export function reminderWhen(moment: Pick<MomentTime, 'instant' | 'timeZone' | 'localDateTime'>) {
  const day = new Intl.DateTimeFormat('en-GB', {
    timeZone: moment.timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(moment.instant);
  return isAllDay(moment.localDateTime) ? day : `${day} at ${moment.localDateTime.slice(11, 16)}`;
}

/** What a reminder says: its title and one line under it. `hidden` keeps the moment a surprise. */
export function reminderMessage(
  reminder: Pick<DueReminder, 'moment' | 'offset' | 'item'>,
  deckName: string,
  hidden = false,
): { title: string; body: string } {
  const { moment, offset, item } = reminder;
  // An item of the day (M34): “In 15 minutes: Ceremony”, then when, where and of which moment.
  if (item && !hidden) {
    return {
      title: `In ${String(ITEM_REMINDER_MINUTES)} minutes: ${item.title}`,
      body: [item.time, item.place, moment.headline, deckName].filter(Boolean).join(' · '),
    };
  }
  return {
    title: reminderTitle(hidden ? SURPRISE : moment.headline, offset),
    body: `${reminderWhen(moment)} · ${deckName}`,
  };
}

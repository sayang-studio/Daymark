/** A wall-clock time without a zone: `YYYY-MM-DDTHH:mm` or `YYYY-MM-DDTHH:mm:ss`. */
export type LocalDateTime = string;

/** What is left until a moment, split for display. */
export type Countdown = {
  arrived: boolean;
  totalSeconds: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
};

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const HOUR = 3_600_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    // Throws a RangeError for a zone the runtime doesn't know.
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Whether the runtime knows an IANA time zone by this name. */
export function isTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** Whether a string is a local date and time that exists on the calendar. */
export function isLocalDateTime(local: string): boolean {
  try {
    zonedToInstant(local, 'UTC');
    return true;
  } catch {
    return false;
  }
}

/** The zone's offset from UTC at an instant, in milliseconds. */
export function offsetAt(instant: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(instant)) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  const wall = Date.UTC(
    parts.year ?? 0,
    (parts.month ?? 1) - 1,
    parts.day ?? 1,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
  return wall - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant (epoch milliseconds) at which a wall-clock time occurs in an IANA zone. Like
 * Temporal's `compatible` disambiguation: a time skipped by a daylight saving jump moves forward
 * by the jump, and a time that occurs twice takes the earlier one.
 */
export function zonedToInstant(local: LocalDateTime, timeZone: string): number {
  const m = LOCAL.exec(local);
  if (!m) throw new RangeError(`Not a local date and time: “${local}”`);
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v ?? 0)) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(guess);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) {
    throw new RangeError(`Not a real date and time: “${local}”`);
  }
  // Offsets a day either side bracket any transition near this time.
  const before = offsetAt(guess - 24 * HOUR, timeZone);
  const after = offsetAt(guess + 24 * HOUR, timeZone);
  const fits = [guess - before, guess - after]
    .filter((t) => offsetAt(t, timeZone) === guess - t)
    .sort((a, b) => a - b);
  // No fit: the time was skipped; read it with the offset from before the jump.
  return fits[0] ?? guess - before;
}

/** What is left from `now` until `target` (both epoch milliseconds). */
export function countdown(target: number, now: number): Countdown {
  const totalSeconds = Math.max(0, Math.ceil((target - now) / 1000));
  return {
    arrived: totalSeconds === 0,
    totalSeconds,
    days: Math.floor(totalSeconds / 86_400),
    hours: Math.floor((totalSeconds % 86_400) / 3_600),
    minutes: Math.floor((totalSeconds % 3_600) / 60),
    seconds: totalSeconds % 60,
  };
}

/**
 * The index of the event a deck opens on: the next one still to come, or the most recent one when
 * all have passed; -1 for no events. `targets` are instants in the deck's display order.
 */
export function openingIndex(targets: readonly number[], now: number): number {
  let best = -1;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i] as number;
    const b = best < 0 ? undefined : (targets[best] as number);
    if (t > now) {
      if (b === undefined || b <= now || t < b) best = i;
    } else if (b === undefined || (b <= now && t > b)) {
      best = i;
    }
  }
  return best;
}

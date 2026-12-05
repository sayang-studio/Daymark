// View counts (M22) are kept per deck and per UTC day, so every server and browser agrees on
// which day a visit belongs to whatever its own time zone.

/** How many days the dashboard card and the deck settings chart look back. */
export const VIEW_DAYS = 30;

/** The UTC day of a moment, `YYYY-MM-DD`: the key a visit is counted under. */
export function viewDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** The last `count` UTC days up to and including today's, oldest first. */
export function viewDays(now: number, count = VIEW_DAYS): string[] {
  const today = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate(),
  );
  return Array.from({ length: count }, (_, i) => viewDay(today - (count - 1 - i) * 86_400_000));
}

/** Visits that are a person opening a deck, not a link preview or a crawler fetching it. */
export function countsAsView(userAgent: string | undefined): boolean {
  return !!userAgent && !AUTOMATED.test(userAgent);
}

const AUTOMATED =
  /bot\b|bot\/|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|discord|skype|curl\/|wget\/|python-|node-fetch|undici/i;

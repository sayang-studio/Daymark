// Tests for counting views.
import { describe, expect, it } from 'vitest';

import { countsAsView, viewDay, viewDays } from './views';

describe('view days', () => {
  it('counts a visit under its UTC day, wherever the clock is', () => {
    // 23:30 in Copenhagen on 31 December is still 22:30 UTC that day.
    expect(viewDay(Date.parse('2026-12-31T23:30:00+01:00'))).toBe('2026-12-31');
    expect(viewDay(Date.parse('2027-01-01T00:30:00+01:00'))).toBe('2026-12-31');
    expect(viewDay(Date.parse('2027-01-01T01:30:00+01:00'))).toBe('2027-01-01');
  });

  it('lists the last days oldest first, ending today, across a month and a DST change', () => {
    const days = viewDays(Date.parse('2027-03-29T12:00:00Z'), 5);
    expect(days).toEqual(['2027-03-25', '2027-03-26', '2027-03-27', '2027-03-28', '2027-03-29']);
    const month = viewDays(Date.parse('2027-03-01T00:00:00Z'));
    expect(month).toHaveLength(30);
    expect(month[0]).toBe('2027-01-31');
    expect(month.at(-1)).toBe('2027-03-01');
    expect(new Set(month).size).toBe(30);
  });
});

describe('countsAsView', () => {
  it('counts browsers but not link previews and crawlers', () => {
    expect(
      countsAsView(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
      ),
    ).toBe(true);
    expect(countsAsView('Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)')).toBe(false);
    expect(countsAsView('facebookexternalhit/1.1')).toBe(false);
    expect(countsAsView('WhatsApp/2.23')).toBe(false);
    expect(countsAsView('Mozilla/5.0 (compatible; Googlebot/2.1)')).toBe(false);
    expect(countsAsView('curl/8.7.1')).toBe(false);
    expect(countsAsView(undefined)).toBe(false);
  });
});

// Tests for importing iCalendar files and birthday lists.
import { describe, expect, it } from 'vitest';

import { ImportError, markDuplicates, readImport, type ImportCandidate } from './import';
import { zonedToInstant } from './time';

const CPH = 'Europe/Copenhagen';
const NOW = Date.parse('2026-12-06T12:00:00Z');
const opts = { timeZone: CPH, now: NOW };

const ics = (...body: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', ...body, 'END:VCALENDAR'].join('\r\n');
const vevent = (...props: string[]) => ['BEGIN:VEVENT', ...props, 'END:VEVENT'].join('\r\n');
const only = (preview: { candidates: ImportCandidate[] }) => {
  expect(preview.candidates).toHaveLength(1);
  return preview.candidates[0] as ImportCandidate;
};

describe('readImport: iCalendar', () => {
  it('keeps a TZID time as its wall clock in that zone', () => {
    const c = only(
      readImport(
        'ics',
        ics(vevent('UID:a', 'SUMMARY:Lisbon trip', 'DTSTART;TZID=Europe/Lisbon:20270514T091500')),
        opts,
      ),
    );
    expect(c).toMatchObject({
      headline: 'Lisbon trip',
      localDateTime: '2027-05-14T09:15',
      timeZone: 'Europe/Lisbon',
      repeat: null,
      past: false,
    });
  });

  it('reads UTC times onto the owner’s wall clock, either side of a daylight saving change', () => {
    // Copenhagen moves to summer time at 01:00 UTC on 28 March 2027.
    const preview = readImport(
      'ics',
      ics(
        vevent('UID:before', 'SUMMARY:Before', 'DTSTART:20270328T005900Z'),
        vevent('UID:after', 'SUMMARY:After', 'DTSTART:20270328T010000Z'),
      ),
      opts,
    );
    const byName = Object.fromEntries(preview.candidates.map((c) => [c.headline, c]));
    expect(byName.Before?.localDateTime).toBe('2027-03-28T01:59');
    expect(byName.After?.localDateTime).toBe('2027-03-28T03:00');
    for (const [name, iso] of [
      ['Before', '2027-03-28T00:59:00Z'],
      ['After', '2027-03-28T01:00:00Z'],
    ] as const) {
      const c = byName[name] as ImportCandidate;
      expect(zonedToInstant(c.localDateTime, c.timeZone)).toBe(Date.parse(iso));
    }
  });

  it('reads floating times and whole days in the calendar’s zone, or else the owner’s', () => {
    const own = only(
      readImport('ics', ics(vevent('SUMMARY:Party', 'DTSTART:20270601T190000')), opts),
    );
    expect(own).toMatchObject({ localDateTime: '2027-06-01T19:00', timeZone: CPH });
    const google = readImport(
      'ics',
      ics(
        'X-WR-TIMEZONE:America/New_York',
        vevent('UID:1', 'SUMMARY:Picnic', 'DTSTART:20270601T190000'),
        vevent('UID:2', 'SUMMARY:Holiday', 'DTSTART;VALUE=DATE:20270704'),
      ),
      opts,
    );
    expect(google.candidates.map((c) => [c.localDateTime, c.timeZone])).toEqual([
      ['2027-06-01T19:00', 'America/New_York'],
      ['2027-07-04T00:00', 'America/New_York'],
    ]);
  });

  it('knows Windows and prefixed zone names, and says when it falls back', () => {
    const preview = readImport(
      'ics',
      ics(
        vevent(
          'UID:1',
          'SUMMARY:Outlook',
          'DTSTART;TZID="W. Europe Standard Time":20270301T100000',
        ),
        vevent(
          'UID:2',
          'SUMMARY:Mozilla',
          'DTSTART;TZID=/mozilla.org/20050126_1/Asia/Tokyo:20270302T100000',
        ),
        vevent('UID:3', 'SUMMARY:Odd', 'DTSTART;TZID=Somewhere Else:20270303T100000'),
      ),
      opts,
    );
    expect(preview.candidates.map((c) => c.timeZone)).toEqual(['Europe/Berlin', 'Asia/Tokyo', CPH]);
    expect(preview.candidates[2]?.note).toMatch(/not known/);
  });

  it('turns yearly and monthly rules into repeats and brings other rules in once', () => {
    const preview = readImport(
      'ics',
      ics(
        vevent('UID:1', 'SUMMARY:Anniversary', 'DTSTART;VALUE=DATE:20200815', 'RRULE:FREQ=YEARLY'),
        vevent(
          'UID:2',
          'SUMMARY:Rent',
          'DTSTART;VALUE=DATE:20270101',
          'RRULE:FREQ=MONTHLY;COUNT=12',
        ),
        vevent('UID:3', 'SUMMARY:Choir', 'DTSTART:20270105T190000', 'RRULE:FREQ=WEEKLY;BYDAY=TU'),
      ),
      opts,
    );
    const byName = Object.fromEntries(preview.candidates.map((c) => [c.headline, c]));
    expect(byName.Anniversary).toMatchObject({
      repeat: { every: 'year' },
      past: false,
      note: null,
    });
    expect(byName.Rent?.repeat).toEqual({ every: 'month' });
    expect(byName.Rent?.note).toMatch(/keeps on/);
    expect(byName.Choir).toMatchObject({ repeat: null });
    expect(byName.Choir?.note).toMatch(/weekly/);
  });

  it('unfolds lines, undoes escapes and takes the place as the eyebrow', () => {
    const c = only(
      readImport(
        'ics',
        ics(
          vevent(
            'UID:x',
            'SUMMARY:Dinner\\, drinks \\; da',
            ' ncing',
            'LOCATION:Harbour Hall\\nPier 4',
            'DTSTART:20270210T180000',
            'BEGIN:VALARM',
            'SUMMARY:Alarm text',
            'TRIGGER:-PT15M',
            'END:VALARM',
          ),
        ),
        opts,
      ),
    );
    expect(c.headline).toBe('Dinner, drinks ; dancing');
    expect(c.eyebrow).toBe('Harbour Hall');
  });

  it('marks past moments, sorts by the next time and skips what it can’t use', () => {
    const preview = readImport(
      'ics',
      ics(
        vevent('UID:1', 'SUMMARY:Later', 'DTSTART:20280101T100000'),
        vevent('UID:2', 'SUMMARY:Gone', 'DTSTART:20200101T100000'),
        vevent('UID:3', 'SUMMARY:Soon', 'DTSTART:20270101T100000'),
        vevent('UID:4', 'SUMMARY:No date'),
        vevent('UID:5', 'SUMMARY:Cancelled', 'STATUS:CANCELLED', 'DTSTART:20270101T100000'),
        vevent(
          'UID:1',
          'SUMMARY:Later moved',
          'RECURRENCE-ID:20280101T100000',
          'DTSTART:20280102T100000',
        ),
        vevent('UID:6', 'SUMMARY:Nonsense', 'DTSTART:20270231T100000'),
      ),
      opts,
    );
    expect(preview.candidates.map((c) => [c.headline, c.past])).toEqual([
      ['Soon', false],
      ['Later', false],
      ['Gone', true],
    ]);
    expect(preview.skipped).toBe(4);
  });

  it('brings in once a rule that picks other days, and notes a repeating UTC start', () => {
    const preview = readImport(
      'ics',
      ics(
        vevent(
          'UID:1',
          'SUMMARY:Last day',
          'DTSTART;VALUE=DATE:20270131',
          'RRULE:FREQ=MONTHLY;BYMONTHDAY=-1',
        ),
        vevent(
          'UID:2',
          'SUMMARY:Twice',
          'DTSTART;VALUE=DATE:20270101',
          'RRULE:FREQ=YEARLY;BYMONTH=1,7',
        ),
        vevent(
          'UID:3',
          'SUMMARY:Yearly',
          'DTSTART;VALUE=DATE:20270101',
          'RRULE:FREQ=YEARLY;BYMONTH=1',
        ),
        vevent('UID:4', 'SUMMARY:Utc', 'DTSTART:20270701T150000Z', 'RRULE:FREQ=YEARLY'),
      ),
      opts,
    );
    const byName = Object.fromEntries(preview.candidates.map((c) => [c.headline, c]));
    expect(byName['Last day']?.repeat).toBeNull();
    expect(byName.Twice?.repeat).toBeNull();
    expect(byName.Yearly?.repeat).toEqual({ every: 'year' });
    expect(byName.Utc).toMatchObject({
      localDateTime: '2027-07-01T17:00',
      repeat: { every: 'year' },
    });
    expect(byName.Utc?.note).toMatch(/daylight saving/);
  });

  it('refuses what isn’t a calendar and files that are too large', () => {
    expect(() => readImport('ics', 'hello', opts)).toThrow(ImportError);
    expect(() => readImport('ics', 'x'.repeat(2_000_001), opts)).toThrow(/too large/);
  });

  it('survives malformed lines without throwing', () => {
    const preview = readImport(
      'ics',
      ics(
        'garbage without a colon',
        vevent('DTSTART;TZID="unterminated:20270101T100000', 'SUMMARY:Broken'),
        'END:VEVENT',
        'END:VTODO',
        vevent('SUMMARY:Fine', 'DTSTART:20270101T100000'),
      ),
      opts,
    );
    expect(preview.candidates.map((c) => c.headline)).toEqual(['Fine']);
    expect(preview.skipped).toBe(1);
  });
});

describe('readImport: birthdays', () => {
  it('reads a CSV with a header, ages when the year is known and none when it isn’t', () => {
    const csv = [
      'Name,Birthday',
      'Ana Reyes,1990-03-14',
      '"Lund, Bo",--07-02',
      'Kim Hale,31/12/1985',
      'No date,',
    ].join('\n');
    const preview = readImport('csv', csv, opts);
    expect(preview.skipped).toBe(1);
    const byName = Object.fromEntries(preview.candidates.map((c) => [c.headline, c]));
    expect(byName['Ana Reyes turns {years}']).toMatchObject({
      localDateTime: '1990-03-14T00:00',
      timeZone: CPH,
      repeat: { every: 'year', startYear: 1990 },
      eyebrow: 'Birthday',
    });
    expect(byName['Lund, Bo’s birthday']).toMatchObject({
      localDateTime: '2026-07-02T00:00',
      repeat: { every: 'year' },
      past: false,
    });
    expect(byName['Kim Hale turns {years}']?.localDateTime).toBe('1985-12-31T00:00');
  });

  it('joins first and last names, guesses the delimiter and reads written months', () => {
    const csv = ['First Name;Last Name;Birthday', 'Mo;Park;14 March 1992', 'Ida;;March 3'].join(
      '\r\n',
    );
    const preview = readImport('csv', csv, opts);
    expect(preview.candidates.map((c) => [c.headline, c.localDateTime])).toEqual([
      ['Ida’s birthday', '2026-03-03T00:00'],
      ['Mo Park turns {years}', '1992-03-14T00:00'],
    ]);
  });

  it('reads 03/04 by the owner’s order unless one part can only be a day', () => {
    const csv = 'Ana,03/04/1990\nBo,04/13/1991\n';
    const dayFirst = readImport('csv', csv, { ...opts, dayFirst: true }).candidates;
    const monthFirst = readImport('csv', csv, { ...opts, dayFirst: false }).candidates;
    expect(dayFirst.map((c) => c.localDateTime).sort()).toEqual([
      '1990-04-03T00:00',
      '1991-04-13T00:00',
    ]);
    expect(monthFirst.map((c) => c.localDateTime).sort()).toEqual([
      '1990-03-04T00:00',
      '1991-04-13T00:00',
    ]);
  });

  it('counts the lines past the cap as left out', () => {
    const lines = Array.from({ length: 1010 }, (_, i) => `Person ${String(i)},1990-01-01`);
    const preview = readImport('csv', lines.join('\n'), opts);
    expect(preview.candidates).toHaveLength(1000);
    expect(preview.skipped).toBe(10);
  });

  it('puts 29 February without a year on the last leap year', () => {
    const c = only(readImport('csv', 'Leap,--02-29', opts));
    expect(c.localDateTime).toBe('2024-02-29T00:00');
  });

  it('reads vCards, Apple’s missing year included, and leaves out contacts without a birthday', () => {
    const vcf = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Ana Reyes',
      'BDAY:1990-03-14',
      'END:VCARD',
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Lund;Bo;;;',
      'BDAY;X-APPLE-OMIT-YEAR=1604:1604-07-02',
      'END:VCARD',
      'BEGIN:VCARD',
      'VERSION:4.0',
      'FN:Kim Hale',
      'item1.BDAY:--1231',
      'PHOTO;VALUE=uri:https://example.com/kim.jpg',
      'END:VCARD',
      'BEGIN:VCARD',
      'FN:No birthday',
      'END:VCARD',
    ].join('\r\n');
    const preview = readImport('vcf', vcf, opts);
    expect(preview.candidates.map((c) => [c.headline, c.localDateTime]).sort()).toEqual([
      ['Ana Reyes turns {years}', '1990-03-14T00:00'],
      ['Bo Lund’s birthday', '2026-07-02T00:00'],
      ['Kim Hale’s birthday', '2026-12-31T00:00'],
    ]);
    expect(preview.skipped).toBe(0);
  });

  it('refuses a file that isn’t contacts', () => {
    expect(() => readImport('vcf', 'Name,Birthday', opts)).toThrow(ImportError);
  });
});

describe('markDuplicates', () => {
  it('marks the same headline on the same day, and a yearly moment by its month and day', () => {
    const preview = readImport(
      'ics',
      ics(
        vevent('UID:1', 'SUMMARY:Lisbon  trip', 'DTSTART:20270514T080000'),
        vevent('UID:2', 'SUMMARY:Lisbon trip', 'DTSTART:20270515T080000'),
      ),
      opts,
    );
    const birthdays = readImport('csv', 'Ana Reyes,1990-03-14', opts);
    const marked = markDuplicates(
      [...preview.candidates, ...birthdays.candidates],
      [
        { headline: 'lisbon trip', localDateTime: '2027-05-14T09:15' },
        {
          headline: 'Ana Reyes turns {years}',
          localDateTime: '2000-03-14T00:00',
          repeat: { every: 'year' },
        },
      ],
    );
    expect(marked.map((c) => c.duplicate)).toEqual([true, false, true]);
  });
});

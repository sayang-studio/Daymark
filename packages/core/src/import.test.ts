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

  it('finds the zone a file only defines by its hours', () => {
    const zone = (tzid: string, ...parts: string[][]) =>
      [
        'BEGIN:VTIMEZONE',
        `TZID:${tzid}`,
        ...parts.flatMap(([kind = '', start = '', to = '', rule]) => [
          `BEGIN:${kind}`,
          `DTSTART:${start}`,
          `TZOFFSETTO:${to}`,
          ...(rule ? [`RRULE:FREQ=YEARLY;${rule}`] : []),
          `END:${kind}`,
        ]),
        'END:VTIMEZONE',
      ].join('\r\n');
    const summer = 'BYDAY=-1SU;BYMONTH=3';
    const winter = 'BYDAY=-1SU;BYMONTH=10';
    const preview = readImport(
      'ics',
      ics(
        zone(
          'Customized Time Zone',
          ['STANDARD', '16010101T030000', '+0100', winter],
          ['DAYLIGHT', '16010101T020000', '+0200', summer],
        ),
        zone(
          'Office',
          ['DAYLIGHT', '20070311T020000', '-0400', 'BYDAY=2SU;BYMONTH=3'],
          ['STANDARD', '20071104T020000', '-0500', 'BYDAY=1SU;BYMONTH=11'],
        ),
        // Escaped as text here, quoted on the event.
        zone(
          '(UTC+01:00) Amsterdam\\, Berlin',
          ['STANDARD', '16010101T030000', '+0100', winter],
          ['DAYLIGHT', '16010101T020000', '+0200', summer],
        ),
        // Only the part in force that day: nothing says what it is in winter.
        zone('Summer only', ['DAYLIGHT', '20270328T020000', '+0200']),
        zone('Fixed', ['STANDARD', '19700101T000000', '+0530']),
        zone('Nowhere', ['STANDARD', '19700101T000000', '+0117']),
        zone('Broken', ['STANDARD', '16010101T030000', 'x', 'BYDAY=9XX;BYMONTH=77']),
        vevent('UID:1', 'SUMMARY:A', 'DTSTART;TZID=Customized Time Zone:20270701T100000'),
        vevent('UID:2', 'SUMMARY:B', 'DTSTART;TZID=Office:20270702T100000'),
        vevent('UID:3', 'SUMMARY:C', 'DTSTART;TZID=Fixed:20270703T100000'),
        vevent('UID:4', 'SUMMARY:D', 'DTSTART;TZID=Nowhere:20270704T100000'),
        vevent('UID:5', 'SUMMARY:E', 'DTSTART;TZID=Broken:20270705T100000'),
        vevent(
          'UID:6',
          'SUMMARY:F',
          'DTSTART;TZID="(UTC+01:00) Amsterdam, Berlin":20270706T100000',
        ),
        vevent('UID:7', 'SUMMARY:G', 'DTSTART;TZID=Summer only:20270707T100000'),
      ),
      opts,
    );
    expect(preview.candidates.map((c) => c.timeZone)).toEqual([
      CPH,
      'America/New_York',
      'Asia/Kolkata',
      CPH,
      CPH,
      CPH,
      CPH,
    ]);
    expect(preview.candidates.map((c) => c.note)).toEqual([
      'Time zone “Customized Time Zone” read as Europe/Copenhagen, which keeps the same hours',
      'Time zone “Office” read as America/New_York, which keeps the same hours',
      'Time zone “Fixed” read as Asia/Kolkata, which keeps the same hours',
      expect.stringMatching(/not known/),
      expect.stringMatching(/not known/),
      expect.stringMatching(/Berlin” read as Europe\/Copenhagen/),
      expect.stringMatching(/not known/),
    ]);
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

  it('reads whole days and UTC times of a calendar kept in UTC in the owner’s zone', () => {
    // Google's public holidays say X-WR-TIMEZONE:UTC: midnight UTC would be 01:00 in Copenhagen.
    const { candidates } = readImport(
      'ics',
      ics(
        'X-WR-TIMEZONE:UTC',
        vevent('UID:1', 'SUMMARY:Holiday', 'DTSTART;VALUE=DATE:20270704'),
        vevent('UID:2', 'SUMMARY:Call', 'DTSTART:20270705T100000Z'),
        vevent('UID:3', 'SUMMARY:Floating', 'DTSTART:20270706T100000'),
      ),
      opts,
    );
    expect(candidates.map((c) => [c.localDateTime, c.timeZone])).toEqual([
      ['2027-07-04T00:00', CPH],
      ['2027-07-05T12:00', CPH],
      ['2027-07-06T10:00', 'UTC'],
    ]);
  });

  it('says when midnight is a time of day, not a whole day', () => {
    const { candidates } = readImport(
      'ics',
      ics(
        vevent('UID:1', 'SUMMARY:Whole day', 'DTSTART;VALUE=DATE:20270704'),
        vevent('UID:2', 'SUMMARY:Midnight', 'DTSTART:20270705T000000'),
      ),
      opts,
    );
    expect(candidates.map((c) => c.timed ?? false)).toEqual([false, true]);
  });

  describe('a rule Daymark can’t repeat', () => {
    // NOW is Sunday 6 December 2026, 13:00 in Copenhagen.
    const next = (...props: string[]) =>
      only(readImport('ics', ics(vevent('UID:r', 'SUMMARY:Choir', ...props)), opts));
    it.each([
      ['weekly', ['DTSTART:20200107T190000', 'RRULE:FREQ=WEEKLY'], '2026-12-08T19:00'],
      [
        'on some days',
        ['DTSTART:20200107T190000', 'RRULE:FREQ=WEEKLY;BYDAY=TU,MO'],
        '2026-12-07T19:00',
      ],
      // Every other week from Tuesday 24 November 2026: 8 December, not 1 or 15.
      [
        'every other week',
        ['DTSTART:20261124T190000', 'RRULE:FREQ=WEEKLY;INTERVAL=2'],
        '2026-12-08T19:00',
      ],
      [
        'every other week, later',
        ['DTSTART:20261201T190000', 'RRULE:FREQ=WEEKLY;INTERVAL=2'],
        '2026-12-15T19:00',
      ],
      // Weeks start on Monday unless the rule says otherwise: from Monday this Sunday is off.
      [
        'weeks from Sunday',
        ['DTSTART:20261124T190000', 'RRULE:FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=TU,SU'],
        '2026-12-06T19:00',
      ],
      ['daily, later today', ['DTSTART:20200107T190000', 'RRULE:FREQ=DAILY'], '2026-12-06T19:00'],
      [
        'daily, already over today',
        ['DTSTART:20200107T080000', 'RRULE:FREQ=DAILY'],
        '2026-12-07T08:00',
      ],
      [
        'every third day',
        ['DTSTART:20261201T190000', 'RRULE:FREQ=DAILY;INTERVAL=3'],
        '2026-12-07T19:00',
      ],
      [
        'still running by count',
        ['DTSTART:20261124T190000', 'RRULE:FREQ=WEEKLY;COUNT=3'],
        '2026-12-08T19:00',
      ],
      [
        'without a day left out',
        [
          'DTSTART:20200107T190000',
          'RRULE:FREQ=WEEKLY',
          'EXDATE:20261208T190000,20261222T190000',
          'EXDATE:20261215T190000',
        ],
        '2026-12-29T19:00',
      ],
      ['not begun yet', ['DTSTART:20270105T190000', 'RRULE:FREQ=WEEKLY'], '2027-01-05T19:00'],
    ])('comes in at its next time: %s', (_, props, local) => {
      const c = next(...props);
      expect(c).toMatchObject({ localDateTime: local, repeat: null, past: false });
      expect(c.note).toMatch(/brought in once/);
    });

    it.each([
      [
        'its count is up',
        ['DTSTART:20261124T190000', 'RRULE:FREQ=WEEKLY;COUNT=2'],
        '2026-11-24T19:00',
      ],
      [
        'its end has passed',
        ['DTSTART:20200107T190000', 'RRULE:FREQ=WEEKLY;UNTIL=20200301T180000Z'],
        '2020-01-07T19:00',
      ],
      [
        'its last day has passed',
        ['DTSTART:20200107T190000', 'RRULE:FREQ=DAILY;UNTIL=20261206'],
        null,
      ],
      [
        'the rule is more than days of the week',
        ['DTSTART:20200107T190000', 'RRULE:FREQ=DAILY;BYMONTH=1'],
        '2020-01-07T19:00',
      ],
      [
        'the rule is unreadable',
        ['DTSTART:20200107T190000', 'RRULE:FREQ=WEEKLY;BYDAY=XX'],
        '2020-01-07T19:00',
      ],
      [
        'it began before anyone kept a calendar',
        ['DTSTART:00010107T190000', 'RRULE:FREQ=DAILY'],
        '0001-01-07T19:00',
      ],
    ])('keeps its first time when %s', (_, props, local) => {
      // UNTIL a date counts that whole day in, so today's time is still to come.
      expect(next(...props).localDateTime).toBe(local ?? '2026-12-06T19:00');
    });

    it('names the days of a UTC series in UTC, also across daylight saving', () => {
      // Mondays 23:00 UTC are Tuesdays at midnight in Copenhagen; 01:00 there in summer.
      const c = next(
        'DTSTART:20260706T230000Z',
        'RRULE:FREQ=WEEKLY;BYDAY=MO',
        'EXDATE:20261207T230000Z',
      );
      expect(c).toMatchObject({ localDateTime: '2026-12-15T00:00', timeZone: CPH });
    });

    it('reads a rule at the end of time, and one with very many days left out, at once', () => {
      expect(
        next('DTSTART:99991231T090000', 'RRULE:FREQ=DAILY', 'EXDATE:99991231T090000').localDateTime,
      ).toBe('9999-12-31T09:00');
      const many = 'EXDATE:20260107\r\n'.repeat(100_000).trimEnd();
      const t = performance.now();
      expect(next('DTSTART:20200107T190000', 'RRULE:FREQ=WEEKLY', many).localDateTime).toBe(
        '2026-12-08T19:00',
      );
      // Joining line by line took many seconds; the bound leaves room for a busy machine.
      expect(performance.now() - t).toBeLessThan(3000);
    });

    it('offers the next time where the calendar moved it', () => {
      const c = only(
        readImport(
          'ics',
          ics(
            vevent('UID:r', 'SUMMARY:Choir', 'DTSTART:20200107T190000', 'RRULE:FREQ=WEEKLY'),
            vevent('UID:r', 'RECURRENCE-ID:20261208T190000', 'DTSTART:20261210T200000'),
          ),
          opts,
        ),
      );
      expect(c.localDateTime).toBe('2026-12-10T20:00');
    });

    it('passes over a time the calendar cancelled', () => {
      const c = only({
        candidates: readImport(
          'ics',
          ics(
            vevent('UID:r', 'SUMMARY:Choir', 'DTSTART:20200107T190000', 'RRULE:FREQ=WEEKLY'),
            vevent(
              'UID:r',
              'SUMMARY:Choir',
              'RECURRENCE-ID:20261208T190000',
              'DTSTART:20261208T190000',
              'STATUS:CANCELLED',
            ),
          ),
          opts,
        ).candidates,
      });
      expect(c.localDateTime).toBe('2026-12-15T19:00');
    });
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

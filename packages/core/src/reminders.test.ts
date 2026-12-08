// Tests for when reminders are due.
import { describe, expect, it } from 'vitest';

import {
  nextReminder,
  reminderDate,
  reminderMessage,
  remindersBetween,
  type RemindedEvent,
} from './reminders';
import { VisitorRemindersSchema } from './api';

const HOUR = 3_600_000;
const moment = (over: Partial<RemindedEvent> = {}): RemindedEvent => ({
  id: 'mira',
  localDateTime: '2027-02-14T15:00',
  timeZone: 'Europe/Copenhagen',
  headline: 'Mira turns 7',
  visible: true,
  ...over,
});
const utc = (iso: string) => Date.parse(iso);

describe('reminderDate', () => {
  it('steps back a day, a week and a month, keeping the day a month can hold', () => {
    expect(reminderDate('2027-03-01', 'day')).toBe('2027-02-28');
    expect(reminderDate('2027-03-05', 'week')).toBe('2027-02-26');
    expect(reminderDate('2027-03-31', 'month')).toBe('2027-02-28');
    expect(reminderDate('2027-01-15', 'month')).toBe('2026-12-15');
    expect(reminderDate('2027-01-15', 'today')).toBe('2027-01-15');
  });
});

describe('remindersBetween', () => {
  it('finds each reminder at the chosen local time in the moment’s zone', () => {
    const due = remindersBetween(
      [moment()],
      ['month', 'week', 'day', 'today'],
      '09:00',
      utc('2027-01-01T00:00Z'),
      utc('2027-03-01T00:00Z'),
    );
    // Copenhagen is UTC+1 in winter.
    expect(due.map((d) => [d.offset, new Date(d.instant).toISOString()])).toEqual([
      ['month', '2027-01-14T08:00:00.000Z'],
      ['week', '2027-02-07T08:00:00.000Z'],
      ['day', '2027-02-13T08:00:00.000Z'],
      ['today', '2027-02-14T08:00:00.000Z'],
    ]);
  });

  it('keeps the local time across a daylight saving change', () => {
    // Europe/Copenhagen moves to summer time on 28 March 2027.
    const event = moment({ localDateTime: '2027-04-02T20:00' });
    const due = remindersBetween(
      [event],
      ['week', 'day'],
      '09:00',
      utc('2027-03-01T00:00Z'),
      utc('2027-04-03T00:00Z'),
    );
    expect(due.map((d) => new Date(d.instant).toISOString())).toEqual([
      '2027-03-26T08:00:00.000Z', // winter: UTC+1
      '2027-04-01T07:00:00.000Z', // summer: UTC+2
    ]);
  });

  it('puts a reminder that falls in the spring-forward gap just after it', () => {
    // 02:30 doesn't exist in Copenhagen on 28 March 2027.
    const event = moment({ localDateTime: '2027-03-29T12:00' });
    const [due] = remindersBetween(
      [event],
      ['day'],
      '02:30',
      utc('2027-03-27T00:00Z'),
      utc('2027-03-29T00:00Z'),
    );
    expect(due && new Date(due.instant).toISOString()).toBe('2027-03-28T01:30:00.000Z');
  });

  it('works in another zone than the server’s', () => {
    const event = moment({ timeZone: 'America/Los_Angeles', localDateTime: '2027-07-04T00:00' });
    const due = remindersBetween(
      [event],
      ['today'],
      '08:30',
      utc('2027-07-01T00:00Z'),
      utc('2027-07-10T00:00Z'),
    );
    expect(due.map((d) => new Date(d.instant).toISOString())).toEqual(['2027-07-04T15:30:00.000Z']);
  });

  it('reminds of every time of a repeating moment, with its years filled in', () => {
    const event = moment({
      localDateTime: '2020-02-14T15:00',
      repeat: { every: 'year', startYear: 2020 },
      headline: 'Mira turns {years}',
    });
    const due = remindersBetween(
      [event],
      ['week'],
      '09:00',
      utc('2026-12-01T00:00Z'),
      utc('2028-12-01T00:00Z'),
    );
    expect(due.map((d) => [d.moment.headline, d.moment.localDateTime])).toEqual([
      ['Mira turns 7', '2027-02-14T15:00'],
      ['Mira turns 8', '2028-02-14T15:00'],
    ]);
  });

  it('reminds a month ahead of a monthly moment’s next time, not only the one in view', () => {
    const event = moment({ localDateTime: '2027-01-20T18:00', repeat: { every: 'month' } });
    const due = remindersBetween(
      [event],
      ['month'],
      '09:00',
      utc('2027-01-21T00:00Z'),
      utc('2027-01-22T00:00Z'),
    );
    // By 21 January, the reminder a month before 20 February has gone.
    expect(due.map((d) => d.moment.localDateTime)).toEqual([]);
    const next = remindersBetween(
      [event],
      ['month'],
      '09:00',
      utc('2027-01-20T00:00Z'),
      utc('2027-01-21T00:00Z'),
    );
    expect(next.map((d) => d.moment.localDateTime)).toEqual(['2027-02-20T18:00']);
  });

  it('leaves out hidden moments and the stretch’s own start', () => {
    const at = utc('2027-02-14T08:00Z');
    expect(remindersBetween([moment({ visible: false })], ['today'], '09:00', 0, at)).toEqual([]);
    expect(remindersBetween([moment()], ['today'], '09:00', at, at + HOUR)).toEqual([]);
    expect(remindersBetween([moment()], ['today'], '09:00', at - 1, at)).toHaveLength(1);
  });

  it('sends each reminder once over passes that follow each other', () => {
    const offsets = ['month', 'week', 'day', 'today'] as const;
    let sent = 0;
    for (let t = utc('2027-01-01T00:00Z'); t < utc('2027-03-01T00:00Z'); t += 37 * 60_000) {
      sent += remindersBetween([moment()], offsets, '09:00', t, t + 37 * 60_000).length;
    }
    expect(sent).toBe(4);
  });
});

describe('nextReminder', () => {
  it('is the soonest reminder still to go out', () => {
    expect(nextReminder([moment()], ['week', 'day'], '09:00', utc('2027-02-08T00:00Z'))).toBe(
      utc('2027-02-13T08:00Z'),
    );
  });
  it('is null once a one-time moment has no reminder left', () => {
    expect(nextReminder([moment()], ['week'], '09:00', utc('2027-02-08T00:00Z'))).toBeNull();
    expect(nextReminder([moment()], [], '09:00', 0)).toBeNull();
  });
  it('rolls a repeating moment on to its next time', () => {
    const event = moment({ localDateTime: '2020-02-14T15:00', repeat: { every: 'year' } });
    expect(nextReminder([event], ['week'], '09:00', utc('2027-02-08T00:00Z'))).toBe(
      utc('2028-02-07T08:00Z'),
    );
  });
  it('is far ahead for a moment years away', () => {
    const event = moment({ localDateTime: '2031-06-01T12:00' });
    expect(nextReminder([event], ['day'], '10:00', utc('2027-01-01T00:00Z'))).toBe(
      utc('2031-05-31T08:00Z'),
    );
  });
});

describe('reminderMessage', () => {
  const [due] = remindersBetween([moment()], ['week'], '09:00', 0, utc('2028-01-01T00:00Z'));
  it('names the moment, when it is and the deck', () => {
    expect(due && reminderMessage(due, 'Winter')).toEqual({
      title: 'A week until Mira turns 7',
      body: 'Sunday 14 February at 15:00 · Winter',
    });
  });
  it('keeps a hidden moment a surprise', () => {
    expect(due && reminderMessage(due, 'Winter', true).title).toBe('A week until a surprise');
  });
  it('leaves the time out for a whole day', () => {
    const [d] = remindersBetween(
      [moment({ localDateTime: '2027-02-14T00:00' })],
      ['today'],
      '09:00',
      0,
      utc('2028-01-01T00:00Z'),
    );
    expect(d && reminderMessage(d, 'W').body).toBe('Sunday 14 February · W');
  });
});

describe('VisitorRemindersSchema', () => {
  const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
  it('takes a push subscription or an email', () => {
    expect(
      VisitorRemindersSchema.safeParse({
        by: 'push',
        offsets: ['week'],
        moment: null,
        subscription: {
          endpoint: 'https://fcm.googleapis.com/fcm/send/x',
          keys,
          expirationTime: null,
        },
      }).success,
    ).toBe(true);
    expect(
      VisitorRemindersSchema.safeParse({
        by: 'mail',
        offsets: ['day'],
        moment: 'm1',
        email: 'a@example.com',
      }).success,
    ).toBe(true);
  });
  it('refuses no reminders, repeats and plain http', () => {
    const push = (offsets: string[], endpoint = 'https://push.example/x') =>
      VisitorRemindersSchema.safeParse({
        by: 'push',
        offsets,
        moment: null,
        subscription: { endpoint, keys },
      }).success;
    expect(push([])).toBe(false);
    expect(push(['day', 'day'])).toBe(false);
    expect(push(['day'], 'http://push.example/x')).toBe(false);
  });
});

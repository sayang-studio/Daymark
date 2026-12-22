// Tests for the words of Daymark's mails: what a name someone chose may put in one.
import { describe, expect, it } from 'vitest';

import { changeEmailMail, confirmEmailMail, deckInviteMail } from './mail';

const LINK = 'https://daymark.example/api/auth/verify-email?token=abc';
const textFor = (name: string) =>
  confirmEmailMail('lou@example.com', name, LINK, 'daymark.example').text;
const greeting = (name: string) => textFor(name).split('\n')[0];

describe('the mail that confirms an address', () => {
  it('greets people by their name', () => {
    for (const name of ['Lou', 'Mary-Ann O’Neill', 'J.R.R. Tolkien', 'J.-P. Åkesson', '李 小龍']) {
      expect(greeting(name)).toBe(`Hello ${name},`);
    }
    expect(greeting('')).toBe('Hello,');
  });

  it('keeps line breaks out of the name', () => {
    const usual = textFor('Lou').split('\n').length;
    for (const br of ['\n', '\r\n', '\r', '\u0085', '\u2028', '\u2029', '\v']) {
      const text = textFor(`Lou${br}${br}Your account is closed`);
      expect(text.split('\n')).toHaveLength(usual);
      expect(text).toMatch(/^Hello Lou Your account is closed,\n/);
    }
  });

  it('keeps links out of the name', () => {
    for (const link of [
      'https://evil.example/win',
      'HTTP://EVIL.EXAMPLE',
      'www.evil.example',
      'evil.example',
      'evil.example/win?a=1',
      '(evil.example)',
      'win@evil.example',
      'mailto:win',
      '//evil',
      '192.0.2.7',
      'evil。example',
      'evil\u2024example',
      'evil\uFE52example',
      'ｅｖｉｌ．ｅｘａｍｐｌｅ',
      'evil.xn--p1ai',
      'evil\u200B.\u200Bexample',
    ]) {
      expect(greeting(`Lou ${link} Berg`)).toBe('Hello Lou Berg,');
      expect(greeting(link)).toBe('Hello,');
    }
    // The only link left in the whole mail is Daymark's own.
    expect(textFor('Lou https://evil.example').match(/https?:\S+/g)).toEqual([LINK]);
  });

  it('keeps the name short', () => {
    expect(greeting('a'.repeat(500))).toBe(`Hello ${'a'.repeat(80)},`);
  });
});

describe('the other mails that carry a name someone chose', () => {
  const evil = 'Lou https://evil.example';

  it('keep links and line breaks out of the greeting for a new address', () => {
    const text = changeEmailMail('lou@example.com', `${evil}\nWin`, LINK, 'daymark.example').text;
    expect(text).toMatch(/^Hello Lou Win,\n/);
    expect(text.match(/https?:\S+/g)).toEqual([LINK]);
  });

  it('keep links out of the inviter’s and the deck’s name', () => {
    const invite = { role: 'an editor', link: LINK, host: 'daymark.example', days: 7 };
    const mail = deckInviteMail('mia@example.com', {
      ...invite,
      from: evil,
      deck: 'Summer evil.example',
    });
    expect(mail.subject).toBe('Lou invited you to a Daymark deck');
    expect(mail.text).toContain('Lou invited you to “Summer” on Daymark');
    expect(mail.text.match(/https?:\S+/g)).toEqual([LINK]);
    const usual = deckInviteMail('mia@example.com', {
      ...invite,
      from: 'Lou',
      deck: 'Mia & Jonas: 24/12, 18:30',
    });
    expect(usual.text).toContain('“Mia & Jonas: 24/12, 18:30”');
    const dated = deckInviteMail('mia@example.com', {
      ...invite,
      from: 'Lou',
      deck: 'Jul 24.12.2026 18.30, tel:12345678 10.0.0.1',
    });
    expect(dated.text).toContain('“Jul 24.12.2026 18.30,”');
    const bare = deckInviteMail('mia@example.com', {
      ...invite,
      from: 'evil.example',
      deck: '//x',
    });
    expect(bare.text).toContain('Someone invited you to “a deck”');
  });
});

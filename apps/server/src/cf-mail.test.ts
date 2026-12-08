// Tests for the mailer that sends through Cloudflare Email Sending.
import { describe, expect, it } from 'vitest';

import { emailSendingMailer, parseSender, type EmailBinding } from './cf-mail';

function binding() {
  const sent: Parameters<EmailBinding['send']>[0][] = [];
  const b: EmailBinding = {
    send(message) {
      sent.push(message);
      return Promise.resolve({ messageId: 'm1' });
    },
  };
  return { b, sent };
}

describe('Email Sending mailer', () => {
  it('reads a sender with a name, and one without', () => {
    expect(parseSender('Daymark <daymark@example.com>')).toEqual({
      email: 'daymark@example.com',
      name: 'Daymark',
    });
    expect(parseSender('"Our Daymark" <d@example.com>')).toEqual({
      email: 'd@example.com',
      name: 'Our Daymark',
    });
    expect(parseSender('daymark@example.com')).toBe('daymark@example.com');
  });

  it('sends plain text from the configured sender', async () => {
    const { b, sent } = binding();
    await emailSendingMailer(b, 'Daymark <daymark@example.com>').send({
      to: 'ana@example.com',
      subject: 'Hello',
      text: 'Body',
    });
    expect(sent).toEqual([
      {
        to: 'ana@example.com',
        from: { email: 'daymark@example.com', name: 'Daymark' },
        subject: 'Hello',
        text: 'Body',
      },
    ]);
  });

  it('keeps only headers Email Sending takes, and an unsubscribe link only over HTTPS', async () => {
    const { b, sent } = binding();
    const mailer = emailSendingMailer(b, 'daymark@example.com');
    await mailer.send({
      to: 'a@example.com',
      subject: 's',
      text: 't',
      headers: {
        'List-Unsubscribe': '<https://daymark.example.com/stop?x>',
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        'Auto-Submitted': 'auto-generated',
        'X-Daymark': 'reminder',
        'Message-ID': '<nope>',
      },
    });
    await mailer.send({
      to: 'a@example.com',
      subject: 's',
      text: 't',
      headers: {
        'List-Unsubscribe': '<http://localhost:3000/stop?x>',
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });
    expect(sent[0]?.headers).toEqual({
      'List-Unsubscribe': '<https://daymark.example.com/stop?x>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      'Auto-Submitted': 'auto-generated',
      'X-Daymark': 'reminder',
    });
    expect(sent[1]?.headers).toBeUndefined();
  });

  it('lets a refusal through, so callers log it as they do for SMTP', async () => {
    const mailer = emailSendingMailer(
      {
        send: () =>
          Promise.reject(Object.assign(new Error('no'), { code: 'E_SENDER_NOT_VERIFIED' })),
      },
      'daymark@example.com',
    );
    await expect(mailer.send({ to: 'a@example.com', subject: 's', text: 't' })).rejects.toThrow(
      'no',
    );
  });
});

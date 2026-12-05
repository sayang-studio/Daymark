// Mail on Cloudflare Workers through Email Sending (M38): the Worker's `send_email` binding, the
// counterpart of `smtp.ts` on Node. Password links (M21), reminders (M24) and the admins' daily
// summary of reports all go through the same `Mailer`. Without the binding, nothing is sent.
import type { Mailer } from './mail';

/** The part of a `send_email` binding Daymark uses, so the server needs no Workers types. */
export type EmailBinding = {
  send(message: {
    to: string;
    from: string | { email: string; name: string };
    subject: string;
    text: string;
    headers?: Record<string, string>;
  }): Promise<{ messageId: string }>;
};

/** `Daymark <daymark@example.com>` as Email Sending's address object; a bare address as is. */
export function parseSender(from: string): string | { email: string; name: string } {
  const match = /^\s*"?([^"<]*?)"?\s*<([^<>\s]+@[^<>\s]+)>\s*$/.exec(from);
  if (!match) return from.trim();
  const [, name = '', email = ''] = match;
  return name ? { email, name } : email;
}

/**
 * Email Sending refuses a header outside its list and fails the whole message, so only these
 * (and `X-` ones) go along: reminders' unsubscribe headers, which it takes over HTTPS only, and
 * `Auto-Submitted`.
 */
const ALLOWED_HEADERS = new Set([
  'list-unsubscribe',
  'list-unsubscribe-post',
  'auto-submitted',
  'precedence',
]);

export function emailSendingMailer(binding: EmailBinding, from: string): Mailer {
  const sender = parseSender(from);
  return {
    async send(mail) {
      const kept = Object.entries(mail.headers ?? {}).filter(
        ([name, value]) =>
          (ALLOWED_HEADERS.has(name.toLowerCase()) || /^x-/i.test(name)) &&
          // An `http:` unsubscribe link (a local test address) would make it refuse the mail.
          !(name.toLowerCase() === 'list-unsubscribe' && value.includes('<http:')),
      );
      // One-click unsubscribing needs the link it posts to.
      const hasLink = kept.some(([name]) => name.toLowerCase() === 'list-unsubscribe');
      const headers = Object.fromEntries(
        kept.filter(([name]) => hasLink || name.toLowerCase() !== 'list-unsubscribe-post'),
      );
      await binding.send({
        to: mail.to,
        from: sender,
        subject: mail.subject,
        text: mail.text,
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      });
    },
  };
}

// Node only: mail through an SMTP server with nodemailer. Imported by main.ts, never by the
// Worker, which has no TCP sockets of this kind.
import { createTransport } from 'nodemailer';

import type { SmtpConfig } from './config';
import type { Mailer } from './mail';

export function smtpMailer(config: SmtpConfig): Mailer {
  const transport = createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    ...(config.user && config.password
      ? { auth: { user: config.user, pass: config.password } }
      : {}),
  });
  return {
    async send(mail) {
      await transport.sendMail({ from: config.from, ...mail });
    },
  };
}

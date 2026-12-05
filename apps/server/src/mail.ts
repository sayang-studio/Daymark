// Mail is optional (M21): Daymark works offline without it, and admins copy links by hand. The
// app only knows this interface; `smtp.ts` gives one on Node, and the Worker could give a
// fetch-based provider later.

export type Mail = { to: string; subject: string; text: string };

export type Mailer = { send(mail: Mail): Promise<void> };

/** The message that carries a password link, in the management app's plain words. */
export function passwordResetMail(to: string, name: string, link: string, host: string): Mail {
  return {
    to,
    subject: 'Choose a new Daymark password',
    text: [
      `Hello ${name},`,
      '',
      `Someone, hopefully you, asked to choose a new password for Daymark on ${host}. Open this link to do it:`,
      '',
      link,
      '',
      'It works once, for an hour. If you didn’t ask, ignore this mail: your password stays as it is.',
    ].join('\n'),
  };
}

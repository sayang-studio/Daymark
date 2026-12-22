// Mail is optional (M21): Daymark works offline without it, and admins copy links by hand. The
// app only knows this interface; `smtp.ts` gives one on Node, and the Worker could give a
// fetch-based provider later.

/** `headers` adds a few of its own, such as a reminder's `List-Unsubscribe`. */
export type Mail = { to: string; subject: string; text: string; headers?: Record<string, string> };

export type Mailer = { send(mail: Mail): Promise<void> };

/** Names come from people: one line each, and short, in a subject or a sentence. */
const oneLine = (s: string) =>
  s
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .trim()
    .slice(0, 80);

/**
 * A name for a mail to an address its owner may never have given us: one line, without the words a
 * mail app could turn into a link (`https://…`, `name@…`, `example.com`). Initials keep their dots,
 * and dates and times (“Lisbon: 24.12.2026, 18:30”) theirs.
 */
function nameWithoutLinks(name: string): string {
  const words = oneLine(name.replace(/\p{Cf}/gu, '')).split(/\s+/u);
  const link =
    /\/\/|[\\@]|(?<!\p{N}):(?!$)|:(?!$|\p{N})|[.。．｡․﹒](?:\p{N}|[\p{L}\p{M}\p{N}]{2})/u;
  const date = /^\p{N}{1,4}\.\p{N}{1,2}(?:\.\p{N}{4})?\p{P}*$/u;
  return words.filter((word) => date.test(word) || !link.test(word)).join(' ');
}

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
      'It works once, for a day. If you didn’t ask, ignore this mail: your password stays as it is.',
    ].join('\n'),
  };
}

/** The message that confirms an address (M35): after signing up, or a new address on an account. */
export function confirmEmailMail(to: string, name: string, link: string, host: string): Mail {
  // Whoever types the address picks the name too, so it mustn't carry a message of its own.
  const greeted = nameWithoutLinks(name);
  return {
    to,
    subject: 'Confirm your email for Daymark',
    text: [
      `Hello${greeted ? ` ${greeted}` : ''},`,
      '',
      `Open this link to confirm that ${to} is yours, for Daymark on ${host}:`,
      '',
      link,
      '',
      'It works for a day. If you didn’t sign up, ignore this mail: nothing happens without it.',
    ].join('\n'),
  };
}

/** The link that moves an account to a new address (M46), sent to that address. */
export function changeEmailMail(to: string, name: string, link: string, host: string): Mail {
  const greeted = nameWithoutLinks(name);
  return {
    to,
    subject: 'Confirm your new email for Daymark',
    text: [
      `Hello${greeted ? ` ${greeted}` : ''},`,
      '',
      `Open this link to sign in to Daymark on ${host} with ${to} from now on:`,
      '',
      link,
      '',
      'It works for a day. Until you open it, your account keeps its old address. If you didn’t ask for this, ignore this mail: nothing changes without it.',
    ].join('\n'),
  };
}

/**
 * To the owner of an address someone signed up with again (M35): the sign-up screen says the same
 * whether there is an account, so only this tells them. It holds nothing the other person typed.
 */
export function accountExistsMail(to: string, signIn: string, host: string): Mail {
  return {
    to,
    subject: 'You already have a Daymark account',
    text: [
      'Hello,',
      '',
      `Someone, hopefully you, tried to make an account for Daymark on ${host} with this address. It has one already, so sign in instead:`,
      '',
      signIn,
      '',
      'Sign in the way you did before, or with a new password if you forgot yours. If it wasn’t you, ignore this mail: nothing has changed.',
    ].join('\n'),
  };
}

/** The message that carries a sign-in link (M35). */
export function magicLinkMail(to: string, link: string, host: string, minutes: number): Mail {
  return {
    to,
    subject: 'Your link to sign in to Daymark',
    text: [
      'Hello,',
      '',
      `Open this link to sign in to Daymark on ${host}:`,
      '',
      link,
      '',
      `It works once, for ${String(minutes)} minutes. If you didn’t ask for it, ignore this mail.`,
    ].join('\n'),
  };
}

/**
 * An invitation to a deck by email (M23): a link the person opens to join it, or to make an
 * account for it. The deck's owner learns nothing about the address until it is accepted.
 */
export function deckInviteMail(
  to: string,
  invite: { from: string; deck: string; role: string; link: string; host: string; days: number },
): Mail {
  const from = nameWithoutLinks(invite.from) || 'Someone';
  const deck = nameWithoutLinks(invite.deck) || 'a deck';
  return {
    to,
    subject: `${from} invited you to a Daymark deck`,
    text: [
      'Hello,',
      '',
      `${from} invited you to “${deck}” on Daymark (${invite.host}), as ${invite.role}. Open this link to join it, or to make an account for it:`,
      '',
      invite.link,
      '',
      `It works once, for ${String(invite.days)} days. If you don’t know them or don’t want to join, ignore this mail: nothing happens without it.`,
    ].join('\n'),
    headers: { 'Auto-Submitted': 'auto-generated' },
  };
}

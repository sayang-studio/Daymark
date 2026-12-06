// The server's own commands for the person running it (M46): a way back into an account when
// there is no mail to reset a password by and no admin left to clear a lost second step.
//   node dist/main.js reset-password <email>
//   node dist/main.js clear-second-step <email>
import { randomBytes } from 'node:crypto';

import { clearSecondStep, findUserIdByEmail, resetAccountPassword, type Db } from '@daymark/db';

import { hashPassword } from './access';

export const COMMANDS = ['reset-password', 'clear-second-step'] as const;

export const isCommand = (word: string | undefined): word is (typeof COMMANDS)[number] =>
  (COMMANDS as readonly string[]).includes(word ?? '');

const USAGE = `Usage: node dist/main.js ${COMMANDS.join(' | ')} <email>`;

/** Runs one command and returns the process's exit code; `say` prints a line. */
export async function runCommand(
  args: readonly string[],
  db: Db,
  say: (line: string) => void,
  now: Date,
): Promise<number> {
  const [command, email, ...rest] = args;
  if (!isCommand(command) || !email || rest.length > 0) {
    say(USAGE);
    return 2;
  }
  const userId = findUserIdByEmail(db, email);
  if (!userId) {
    say(`No account has the address ${email}.`);
    return 1;
  }
  if (command === 'reset-password') {
    // Made here, shown once, never stored as it is: the person changes it after signing in.
    const password = randomBytes(18).toString('base64url');
    resetAccountPassword(db, email, await hashPassword(password), now);
    say(`The password for ${email} is now: ${password}`);
    say('Every session of theirs has ended. Sign in with it, then change it under Account.');
    return 0;
  }
  const had = clearSecondStep(db, userId);
  const what = [
    ...(had.app ? ['the authenticator app'] : []),
    ...(had.passkeys > 0
      ? [`${String(had.passkeys)} passkey${had.passkeys === 1 ? '' : 's'}`]
      : []),
  ];
  say(
    what.length > 0
      ? `Cleared ${what.join(' and ')} from ${email}: they sign in with their password alone and can set a second step again.`
      : `${email} had no second step to clear.`,
  );
  return 0;
}

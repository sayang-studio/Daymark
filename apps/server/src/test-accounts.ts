// For tests only: since M35 joining on one's own needs a confirmed address, so tests make every
// account after the first as an admin's invitation does, then sign in with it.
import { countUsers, type Db } from '@daymark/db';

import type { Auth } from './auth';

/**
 * The request that gets a test person signed in: the very first account signs up (and is signed
 * in at once); everyone after is made like an invitation and signs in with their password.
 */
export async function joining(
  auth: Auth,
  db: Db,
  email: string,
  name: string,
  password: string,
): Promise<{ path: string; json: Record<string, string> }> {
  if (countUsers(db) === 0) {
    return { path: '/api/auth/sign-up/email', json: { email, name, password } };
  }
  await auth.api.createUser({
    body: { email, password, name, role: 'user', data: { emailVerified: true } },
  });
  return { path: '/api/auth/sign-in/email', json: { email, password } };
}

// Signing in to the Android app (M49). The app opens the web sign-in in the phone's browser, so
// every way in works there; once someone is signed in, the page asks for a one-time code and hands
// it to the app on its own scheme. The app swaps the code for its token, proving with PKCE that it
// is the app that asked. The token is a row beside the personal access tokens, stored hashed.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { AppAuthorizeSchema, AppTokenSchema } from '@daymark/core';
import {
  APP_IDLE_MS,
  createAppCode,
  createToken,
  endAppSignIn,
  getUser,
  takeAppCode,
  trimAppSignIns,
  type Db,
  type User,
} from '@daymark/db';
import { Hono, type Context } from 'hono';
import type { z } from 'zod';

import type { TokenHasher } from './secrets';
import { bearerToken, invalidToken, newToken, TOKEN_PREFIX } from './tokens';

type Env = { Variables: { user: User } };

type Options = {
  db: Db;
  hashToken: TokenHasher;
  body: <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;
  now: () => number;
};

/** How long a code works: the browser hands it to the app at once. */
export const APP_CODE_MS = 5 * 60_000;

/** Whether a verifier is the one behind a challenge (PKCE, S256). */
function provesChallenge(verifier: string, challenge: string): boolean {
  const made = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const asked = Buffer.from(challenge);
  return made.length === asked.length && timingSafeEqual(made, asked);
}

/** For the signed-in browser: a code for the app that made this challenge. Sessions only. */
export function appAuthorizeApi({ db, hashToken, body, now }: Options) {
  const api = new Hono<Env>();
  api.post('/app/authorize', async (c) => {
    const { challenge } = await body(c, AppAuthorizeSchema);
    const code = randomBytes(24).toString('base64url');
    const t = now();
    createAppCode(
      db,
      {
        codeHash: (await hashToken(code)).current,
        userId: c.get('user').id,
        challenge,
        expiresAt: new Date(t + APP_CODE_MS),
      },
      new Date(t),
    );
    c.header('Cache-Control', 'no-store');
    return c.json({ code }, 201);
  });
  return api;
}

/** For the app: swapping a code for its token, and signing out. Neither uses a session. */
export function appTokenApi({ db, hashToken, body, now }: Options) {
  const api = new Hono();
  api.post('/token', async (c) => {
    const input = await body(c, AppTokenSchema);
    c.header('Cache-Control', 'no-store');
    const at = new Date(now());
    // The code is used up before anything is checked, so a wrong verifier gets one try.
    const taken = takeAppCode(db, (await hashToken(input.code)).current, at);
    const user = taken && getUser(db, taken.userId);
    if (!user || !provesChallenge(input.verifier, taken.challenge)) {
      return c.json(
        { error: 'That sign-in ran out or was used before. Sign in again.', code: 'app-code' },
        400,
      );
    }
    trimAppSignIns(db, user.id, at);
    const token = newToken();
    const { expiresAt } = createToken(db, user.id, {
      name: input.device ? `Android app · ${input.device}` : 'Android app',
      scope: 'write',
      kind: 'app',
      tokenHash: (await hashToken(token)).current,
      prefix: token.slice(0, TOKEN_PREFIX.length + 4),
      expiresAt: new Date(at.getTime() + APP_IDLE_MS),
    });
    return c.json(
      { token, expiresAt, user: { id: user.id, name: user.name, email: user.email } },
      201,
    );
  });
  api.delete('/session', async (c) => {
    const token = bearerToken(c);
    const hash = token ? await hashToken(token) : null;
    if (!hash || !endAppSignIn(db, [hash.current, ...hash.earlier])) return invalidToken(c);
    return c.body(null, 204);
  });
  return api;
}

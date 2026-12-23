// Tests for the words after opening the link sent to a new email address.
import { describe, expect, it } from 'vitest';

import { emailChangeWords } from './email-change';

const words = (search: string) => emailChangeWords(search, 'ana@example.com');

describe('emailChangeWords', () => {
  it('says the address changed, or why the link didn’t do it', () => {
    expect(words('?email=changed')).toEqual({
      done: 'Your email is changed. You sign in with ana@example.com from now on.',
    });
    expect(words('?email=changed&error=TOKEN_EXPIRED')).toMatchObject({
      error: expect.stringContaining('expired') as string,
    });
    expect(words('?email=changed&error=EMAIL_TAKEN')).toMatchObject({
      error: expect.stringContaining('Another account has that address') as string,
    });
    expect(words('?email=changed&error=INVALID_USER')).toMatchObject({
      error: expect.stringContaining('for another account') as string,
    });
    expect(words('?email=changed&error=INVALID_TOKEN')).toMatchObject({
      error: expect.stringContaining('used before') as string,
    });
  });
  it('leaves other visits, and a provider’s errors, alone', () => {
    expect(words('')).toBeNull();
    expect(words('?linked=github')).toBeNull();
    expect(words('?error=EMAIL_NOT_CONFIRMED')).toBeNull();
  });
});

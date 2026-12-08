// Tests for the sign-up form's bot guard.
import { describe, expect, it } from 'vitest';

import { MAX_FORM_MS, MIN_FORM_MS, joinForms } from './join';

describe('the sign-up form’s bot guard', () => {
  const forms = joinForms('a test secret that is long enough to sign forms');
  const T = 1_800_000_000_000;

  it('takes a form opened long enough ago', async () => {
    const token = await forms.issue(T);
    expect(await forms.check(token, T + MIN_FORM_MS)).toBe('ok');
    expect(await forms.check(token, T + 500)).toBe('too-fast');
    expect(await forms.check(token, T + MAX_FORM_MS + 1)).toBe('stale');
  });

  it('refuses a time nobody signed, or another server signed', async () => {
    const token = await forms.issue(T);
    const [, mac] = token.split('.');
    expect(await forms.check(`${String(T - 60_000)}.${mac ?? ''}`, T)).toBe('stale');
    expect(await forms.check(undefined, T)).toBe('stale');
    expect(await forms.check('nonsense', T)).toBe('stale');
    const other = joinForms('another secret that is long enough to sign forms');
    expect(await other.check(token, T + MIN_FORM_MS)).toBe('stale');
  });
});

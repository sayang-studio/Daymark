// Tests for safeError, which keeps secrets out of the log.
import { describe, expect, it } from 'vitest';

import { safeError } from './log';

describe('safeError', () => {
  it('keeps a failed query’s statement and drops its values', () => {
    const error = new Error('Failed query: update api_tokens set token_hash = ?\nparams: h1:abc');
    const line = safeError(error);
    expect(line).toContain('Failed query: update api_tokens');
    expect(line).not.toContain('h1:abc');
    expect(line).toMatch(/\n\s+at /);
  });

  it('says little of what isn’t an error', () => {
    expect(safeError({ password: 'x' })).toBe('A non-error was thrown');
  });
});

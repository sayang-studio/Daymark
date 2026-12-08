// Tests for telling iOS apart when offering to add a deck to the Home Screen.
import { describe, expect, it } from 'vitest';

import { isIos } from './install';

describe('isIos', () => {
  it('finds iPhones and iPads, which ask to be added by hand', () => {
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
    expect(isIos(iphone, 'iPhone', 5)).toBe(true);
    // An iPad says it is a Mac, but has a touch screen.
    const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
    expect(isIos(ipad, 'MacIntel', 5)).toBe(true);
    expect(isIos(ipad, 'MacIntel', 0)).toBe(false);
    expect(isIos('Mozilla/5.0 (Linux; Android 15) Chrome/130', 'Linux armv8l', 5)).toBe(false);
  });
});

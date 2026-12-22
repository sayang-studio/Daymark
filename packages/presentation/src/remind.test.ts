// Tests for what the reminder sheet says when something fails (M24).
import { describe, expect, it } from 'vitest';

import { failureWords } from './remind-browser';

describe('failureWords', () => {
  it('never shows a browser’s own message', () => {
    const webkit = new DOMException('User denied push permission', 'NotAllowedError');
    expect(failureWords(webkit, 'Couldn’t turn on notifications.')).toBe(
      'Notifications are off for this site. Allow them in your browser’s settings, or use email.',
    );
    expect(failureWords(new TypeError('Load failed'), 'Couldn’t send.')).toBe('Couldn’t send.');
    expect(failureWords('odd', 'Couldn’t send.')).toBe('Couldn’t send.');
  });
});

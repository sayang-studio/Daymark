import { describe, expect, it } from 'vitest';

import { lastSeen } from './pages/People';

describe('lastSeen', () => {
  const now = new Date(2026, 11, 5, 15, 0).getTime();
  it('says today, yesterday, a date or never', () => {
    expect(lastSeen(null, now)).toBe('Never');
    expect(lastSeen(new Date(2026, 11, 5, 0, 5).toISOString(), now)).toBe('Today');
    expect(lastSeen(new Date(2026, 11, 4, 23, 59).toISOString(), now)).toBe('Yesterday');
    expect(lastSeen(new Date(2026, 10, 28, 12, 0).toISOString(), now)).toBe('28 Nov 2026');
  });
});

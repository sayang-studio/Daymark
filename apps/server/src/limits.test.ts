// Tests for the rate limits.
import { describe, expect, it } from 'vitest';

import { ADDRESS_RULES, PERSON_RULES, rateLimits } from './limits';

describe('rateLimits', () => {
  it('counts a narrow rule and the general one, per person', () => {
    const check = rateLimits(PERSON_RULES);
    const t = 1_000_000;
    for (let i = 0; i < 10; i++) expect(check('ana', 'POST', '/api/reports', t)).toBeNull();
    expect(check('ana', 'POST', '/api/reports', t)).toBe(3600);
    // Someone else, another route, or reading the list: not held back.
    expect(check('ben', 'POST', '/api/reports', t)).toBeNull();
    expect(check('ana', 'GET', '/api/reports', t)).toBeNull();
    // A new window.
    expect(check('ana', 'POST', '/api/reports', t + 3_600_000)).toBeNull();
  });

  it('holds back a flood of anything', () => {
    const check = rateLimits(ADDRESS_RULES);
    const t = 5_000_000;
    let refused = 0;
    for (let i = 0; i < 1300; i++) if (check('203.0.113.9', 'GET', '/api/public/x', t)) refused++;
    expect(refused).toBe(100);
    for (let i = 0; i < 120; i++) check('198.51.100.1', 'GET', '/api/invites/abc', t);
    expect(check('198.51.100.1', 'GET', '/api/invites/abc', t)).toBe(900);
  });
});

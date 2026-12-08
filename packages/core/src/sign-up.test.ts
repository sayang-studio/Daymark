// Tests for the sign-up domain list.
import { describe, expect, it } from 'vitest';

import { EmailDomainSchema, InstanceSettingsSchema, DEFAULT_SETTINGS } from './schema';
import { domainAllowed, emailDomain, parseDomainList } from './sign-up';

describe('the sign-up domain list', () => {
  it('lets any domain in while the list is empty', () => {
    expect(domainAllowed('juno@example.test', [])).toBe(true);
  });

  it('lets only the listed domains in, without case and not their subdomains', () => {
    const list = ['example.test', 'family.example'];
    expect(domainAllowed('Juno@Example.TEST', list)).toBe(true);
    expect(domainAllowed('rosa@family.example', list)).toBe(true);
    expect(domainAllowed('sam@other.example', list)).toBe(false);
    expect(domainAllowed('sam@mail.example.test', list)).toBe(false);
    // The last @ decides, as mail servers read it.
    expect(domainAllowed('"a@example.test"@other.example', list)).toBe(false);
    expect(emailDomain('a@b@Example.test')).toBe('example.test');
  });

  it('reads a typed list and checks each domain', () => {
    expect(parseDomainList(' @Example.test, family.example\nexample.test ')).toEqual([
      'example.test',
      'family.example',
    ]);
    expect(EmailDomainSchema.safeParse('example.test').success).toBe(true);
    expect(EmailDomainSchema.safeParse('localhost').success).toBe(false);
    expect(EmailDomainSchema.safeParse('exa mple.test').success).toBe(false);
    expect(EmailDomainSchema.safeParse('-bad.example').success).toBe(false);
  });

  it('starts closed with no list, and knows approval', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ registration: 'closed', signUpDomains: [] });
    const parsed = InstanceSettingsSchema.safeParse({
      ...DEFAULT_SETTINGS,
      registration: 'approval',
      signUpDomains: ['Example.TEST'],
    });
    expect(parsed.success && parsed.data.signUpDomains).toEqual(['example.test']);
  });
});

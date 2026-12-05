// Two-step sign-in (M31): who must have a second step, and the recovery codes' one spelling.
import type { InstanceSettings, UserRole } from './schema';

/** Whether this Daymark asks someone with this role for more than a password. */
export function secondStepRequired(setting: InstanceSettings['secondStep'], role: UserRole) {
  return setting === 'everyone' || (setting === 'admins' && role === 'admin');
}

/** Letters and digits that can't be mistaken for each other when copied by hand. */
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const RECOVERY_CODE_COUNT = 10;

/**
 * Ten recovery codes like `k7m2p-x9qrt`: ten characters from 31, about 49 bits each. They are
 * stored only as keyed hashes and tried a few times a minute at most, which is plenty.
 */
export function makeRecoveryCodes(random: (bytes: Uint8Array) => Uint8Array): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const chars: string[] = [];
    // Rejection sampling keeps every character equally likely: 248 is 8 × 31.
    while (chars.length < 10) {
      for (const byte of random(new Uint8Array(16))) {
        if (byte < 248 && chars.length < 10) chars.push(RECOVERY_ALPHABET[byte % 31] ?? '');
      }
    }
    return `${chars.slice(0, 5).join('')}-${chars.slice(5).join('')}`;
  });
}

/**
 * A recovery code as typed, in the one form that is hashed: lower case, without spaces or the
 * dash; `null` when it can't be one.
 */
export function normalizeRecoveryCode(input: string): string | null {
  const code = input.toLowerCase().replace(/[\s-]/g, '');
  if (code.length !== 10) return null;
  for (const char of code) if (!RECOVERY_ALPHABET.includes(char)) return null;
  return code;
}

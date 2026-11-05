import { randomInt } from 'node:crypto';

import {
  PASSWORD_RULE,
  TEMP_PASSWORD_LENGTH,
} from '../../config/business.constants';

// Unambiguous characters only (no 0/O, 1/l/I), so an admin can read it out to a user.
const LETTERS = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const ALPHABET = LETTERS + DIGITS;

const pick = (chars: string) => chars[randomInt(chars.length)];

// ACC-07a: cryptographically random temporary password that always satisfies PASSWORD_RULE.
export const generateTemporaryPassword = (
  length: number = TEMP_PASSWORD_LENGTH,
): string => {
  const chars = [pick(LETTERS), pick(DIGITS)];
  while (chars.length < length) chars.push(pick(ALPHABET));

  // Fisher-Yates shuffle so the guaranteed letter and digit are not always first.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  const password = chars.join('');
  if (!PASSWORD_RULE.test(password)) {
    throw new Error('Generated temporary password violates PASSWORD_RULE');
  }
  return password;
};

import { PASSWORD_RULE, TEMP_PASSWORD_LENGTH } from '../../config/business.constants';
import { generateTemporaryPassword } from './temporary-password';

describe('generateTemporaryPassword (ACC-07a)', () => {
  it('always satisfies the password rules', () => {
    for (let i = 0; i < 1000; i++) {
      const password = generateTemporaryPassword();
      expect(password).toHaveLength(TEMP_PASSWORD_LENGTH);
      expect(password).toMatch(PASSWORD_RULE);
    }
  });

  it('avoids ambiguous characters', () => {
    for (let i = 0; i < 200; i++) {
      expect(generateTemporaryPassword()).not.toMatch(/[0O1lI]/);
    }
  });

  it('produces different passwords', () => {
    const passwords = new Set(Array.from({ length: 200 }, () => generateTemporaryPassword()));
    expect(passwords.size).toBe(200);
  });
});

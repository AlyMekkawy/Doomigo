import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { DeactivateAccountDto } from './deactivate-account.dto';

const fields = async (plain: Record<string, unknown>) =>
  (
    await validate(plainToInstance(DeactivateAccountDto, plain), {
      whitelist: true,
      forbidNonWhitelisted: true,
    })
  ).map((error) => error.property);

// ACC-12: the confirmation is the current password.
describe('DeactivateAccountDto (ACC-12)', () => {
  it('accepts a password', async () => {
    expect(await fields({ password: 'secret123' })).toEqual([]);
  });

  it.each([
    [{}, 'password'],
    [{ password: '' }, 'password'],
    [{ password: 123 }, 'password'],
    [{ password: 'secret123', confirm: true }, 'confirm'],
  ])('rejects %j on %s', async (body, field) => {
    expect(await fields(body)).toEqual([field]);
  });
});

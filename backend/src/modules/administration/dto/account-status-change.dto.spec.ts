import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { AccountStatusChangeDto } from './account-status-change.dto';

// Mirrors the global ValidationPipe (transform: true, whitelist, forbidNonWhitelisted).
const parse = async (body: Record<string, unknown>) => {
  const dto = plainToInstance(AccountStatusChangeDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

describe('AccountStatusChangeDto (ACC-16, ACC-15)', () => {
  it('accepts an empty body', async () => {
    const { dto, fields } = await parse({});
    expect(fields).toEqual([]);
    expect(dto.reason).toBeUndefined();
  });

  it('trims the reason', async () => {
    const { dto, fields } = await parse({ reason: '  Abusive comments  ' });
    expect(fields).toEqual([]);
    expect(dto.reason).toBe('Abusive comments');
  });

  it('treats a blank reason as no reason', async () => {
    const { dto, fields } = await parse({ reason: '   ' });
    expect(fields).toEqual([]);
    expect(dto.reason).toBeUndefined();
  });

  it('accepts 500 characters after trimming', async () => {
    const { fields } = await parse({ reason: ` ${'x'.repeat(500)} ` });
    expect(fields).toEqual([]);
  });

  it.each([
    [{ reason: 'x'.repeat(501) }, ['reason']],
    [{ reason: 42 }, ['reason']],
    [{ status: 'ACTIVE' }, ['status']],
  ])('rejects %j', async (body, expected) => {
    const { fields } = await parse(body);
    expect(fields).toEqual(expected);
  });
});

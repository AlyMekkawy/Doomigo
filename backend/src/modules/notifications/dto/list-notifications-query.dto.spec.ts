import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ListNotificationsQueryDto } from './list-notifications-query.dto';

const parse = async (query: Record<string, string>) => {
  const dto = plainToInstance(ListNotificationsQueryDto, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

describe('ListNotificationsQueryDto (GEN-01)', () => {
  it('defaults to page 1 and limit 10 (GEN-05) with no unread filter', async () => {
    const { dto, fields } = await parse({});

    expect(fields).toEqual([]);
    expect(dto).toMatchObject({ page: 1, limit: 10 });
    expect(dto.unread).toBeUndefined();
  });

  it.each([
    ['true', true],
    ['false', false],
  ])('parses unread=%s as %s', async (value, expected) => {
    const { dto, fields } = await parse({ unread: value });

    expect(fields).toEqual([]);
    expect(dto.unread).toBe(expected);
  });

  it.each(['yes', '1', 'TRUE', ''])('rejects unread=%j', async (value) => {
    const { fields } = await parse({ unread: value });

    expect(fields).toEqual(['unread']);
  });
});

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { Role } from '../../../common/enums/shared.enums';
import { AccountStatus } from '../users.enums';
import { ListAccountsQueryDto } from './list-accounts-query.dto';

// Query strings arrive as strings; mirrors the global ValidationPipe (transform: true).
const parse = async (query: Record<string, string>) => {
  const dto = plainToInstance(ListAccountsQueryDto, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

describe('ListAccountsQueryDto (ACC-14)', () => {
  it('defaults to page 1 and limit 20', async () => {
    const { dto, fields } = await parse({});
    expect(fields).toEqual([]);
    expect(dto).toMatchObject({ page: 1, limit: 20 });
  });

  it('accepts every filter together and converts numbers', async () => {
    const { dto, fields } = await parse({
      page: '2',
      limit: '100',
      search: '  jane  ',
      role: Role.AIRLINE_MODERATOR,
      status: AccountStatus.DEACTIVATED,
    });
    expect(fields).toEqual([]);
    expect(dto).toMatchObject({
      page: 2,
      limit: 100,
      search: 'jane',
      role: Role.AIRLINE_MODERATOR,
      status: AccountStatus.DEACTIVATED,
    });
  });

  it('ignores a blank search', async () => {
    const { dto, fields } = await parse({ search: '   ' });
    expect(fields).toEqual([]);
    expect(dto.search).toBeUndefined();
  });

  it.each([
    [{ page: '0' }, 'page'],
    [{ page: '1.5' }, 'page'],
    [{ page: 'abc' }, 'page'],
    [{ limit: '0' }, 'limit'],
    [{ limit: '101' }, 'limit'],
    [{ role: 'SUPERUSER' }, 'role'],
    [{ status: 'active' }, 'status'],
    [{ search: 'x'.repeat(101) }, 'search'],
    [{ sort: 'email' }, 'sort'],
  ])('rejects %j', async (query, field) => {
    const { fields } = await parse(query);
    expect(fields).toEqual([field]);
  });
});

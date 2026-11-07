import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { AuditAction } from '../administration.enums';
import { ListAuditLogsQueryDto } from './list-audit-logs-query.dto';

const ID = '64b7f0c2a1b2c3d4e5f60718';

// Query strings arrive as strings; mirrors the global ValidationPipe (transform: true).
const parse = async (query: Record<string, string>) => {
  const dto = plainToInstance(ListAuditLogsQueryDto, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

describe('ListAuditLogsQueryDto (GEN-07)', () => {
  it('defaults to page 1 and limit 10 with no filters', async () => {
    const { dto, fields } = await parse({});
    expect(fields).toEqual([]);
    expect(dto).toMatchObject({ page: 1, limit: 10 });
  });

  it('accepts every filter together, including a one-day range', async () => {
    const { dto, fields } = await parse({
      page: '2',
      limit: '25',
      action: AuditAction.ACCOUNT_SUSPENDED,
      actorUserId: ID,
      targetType: 'USER',
      targetId: ID,
      from: '2026-11-07',
      to: '2026-11-07',
    });
    expect(fields).toEqual([]);
    expect(dto).toMatchObject({
      page: 2,
      limit: 25,
      action: AuditAction.ACCOUNT_SUSPENDED,
      actorUserId: ID,
      targetType: 'USER',
      targetId: ID,
      from: '2026-11-07',
      to: '2026-11-07',
    });
  });

  it.each([
    [{ action: 'account_suspended' }, ['action']],
    [{ action: 'DROP_TABLE' }, ['action']],
    [{ actorUserId: 'not-an-id' }, ['actorUserId']],
    [{ targetId: '123' }, ['targetId']],
    [{ targetType: 'X'.repeat(51) }, ['targetType']],
    [{ from: '2026-02-30' }, ['from']],
    [{ to: '2026-11-07T00:00:00Z' }, ['to']],
    [{ from: '2026-11-07', to: '2026-11-06' }, ['to']],
    [{ limit: '101' }, ['limit']],
    [{ unknown: 'x' }, ['unknown']],
  ])('rejects %j', async (query, expected) => {
    const { fields } = await parse(query as Record<string, string>);
    expect(fields).toEqual(expected);
  });
});

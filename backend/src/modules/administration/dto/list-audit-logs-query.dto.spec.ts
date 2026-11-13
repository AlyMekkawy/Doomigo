import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Types } from 'mongoose';

import { AuditAction } from '../administration.enums';
import { ListAuditLogsQueryDto } from './list-audit-logs-query.dto';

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
    const actorUserId = new Types.ObjectId().toString();
    const targetId = new Types.ObjectId().toString();
    const { dto, fields } = await parse({
      page: '2',
      limit: '100',
      action: AuditAction.CONTENT_DELETED,
      actorUserId,
      targetType: 'BLOG_POST',
      targetId,
      from: '2026-11-10',
      to: '2026-11-10',
    });
    expect(fields).toEqual([]);
    expect(dto).toMatchObject({
      page: 2,
      limit: 100,
      action: AuditAction.CONTENT_DELETED,
      actorUserId,
      targetType: 'BLOG_POST',
      targetId,
      from: '2026-11-10',
      to: '2026-11-10',
    });
  });

  it.each([
    [{ action: 'content_deleted' }, ['action']],
    [{ actorUserId: 'not-an-id' }, ['actorUserId']],
    [{ targetId: '123' }, ['targetId']],
    [{ targetType: 'X'.repeat(51) }, ['targetType']],
    [{ from: '2026-02-30' }, ['from']],
    [{ to: '2026-11-1' }, ['to']],
    [{ from: '2026-11-10', to: '2026-11-09' }, ['to']],
    [{ limit: '101' }, ['limit']],
    [{ page: '0' }, ['page']],
    [{ sort: 'createdAt' }, ['sort']],
  ])('rejects %j on %j', async (query, expected) => {
    const { fields } = await parse(query as Record<string, string>);
    expect(fields).toEqual(expected);
  });

  it('accepts a targetType of exactly 50 characters', async () => {
    const { fields } = await parse({ targetType: 'X'.repeat(50) });
    expect(fields).toEqual([]);
  });
});

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { BookingStatus } from '../../../common/enums/shared.enums';
import { AdminBookingType } from '../administration.enums';
import { ListAdminBookingsQueryDto } from './list-admin-bookings-query.dto';

// Query strings arrive as strings; mirrors the global ValidationPipe (transform: true).
const parse = async (query: Record<string, string>) => {
  const dto = plainToInstance(ListAdminBookingsQueryDto, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, fields: errors.map((e) => e.property) };
};

describe('ListAdminBookingsQueryDto (ACC-17)', () => {
  it('defaults to page 1 and limit 20 with no filters', async () => {
    const { dto, fields } = await parse({});
    expect(fields).toEqual([]);
    expect(dto).toMatchObject({ page: 1, limit: 20 });
  });

  it('accepts every filter together, including a one-day range', async () => {
    const { dto, fields } = await parse({
      page: '3',
      limit: '50',
      type: AdminBookingType.FLIGHT,
      status: BookingStatus.EXPIRED,
      from: '2026-10-04',
      to: '2026-10-04',
    });
    expect(fields).toEqual([]);
    expect(dto).toMatchObject({
      page: 3,
      limit: 50,
      type: AdminBookingType.FLIGHT,
      status: BookingStatus.EXPIRED,
      from: '2026-10-04',
      to: '2026-10-04',
    });
  });

  it.each([
    [{ type: 'flight' }, ['type']],
    [{ status: 'REFUNDED' }, ['status']],
    [{ from: '2026-02-30' }, ['from']],
    [{ from: '2026-10-1' }, ['from']],
    [{ to: '2026-10-01T00:00:00Z' }, ['to']],
    [{ from: '2026-10-05', to: '2026-10-04' }, ['to']],
    [{ from: 'bad', to: '2026-10-04' }, ['from']],
    [{ limit: '101' }, ['limit']],
    [{ sort: 'amount' }, ['sort']],
  ])('rejects %j', async (query, expected) => {
    const { fields } = await parse(query);
    expect(fields).toEqual(expected);
  });
});

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { BookingStatus } from '../../../common/enums/shared.enums';
import { ProviderType } from '../../users/users.enums';
import { AdminAnalyticsQueryDto } from './admin-analytics-query.dto';

describe('AdminAnalyticsQueryDto (BON-01)', () => {
  const transformAndValidate = (plain: Record<string, unknown>) => {
    const dto = plainToInstance(AdminAnalyticsQueryDto, plain);
    return validate(dto);
  };

  it('accepts an empty query and sets default pagination (GEN-05)', async () => {
    const dto = plainToInstance(AdminAnalyticsQueryDto, {});
    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(10);
    expect(dto.type).toBeUndefined();
    expect(dto.status).toBeUndefined();
    expect(dto.from).toBeUndefined();
    expect(dto.to).toBeUndefined();
    expect(dto.providerId).toBeUndefined();
  });

  it('accepts valid date range, type, status, and providerId', async () => {
    const errors = await transformAndValidate({
      from: '2026-10-01',
      to: '2026-10-31',
      type: ProviderType.AIRLINE,
      status: BookingStatus.CONFIRMED,
      providerId: '654321654321654321654321',
      page: 2,
      limit: 25,
    });

    expect(errors).toHaveLength(0);
  });

  it('rejects invalid date formats', async () => {
    const badFrom = await transformAndValidate({ from: '01-10-2026' });
    expect(badFrom).toHaveLength(1);
    expect(badFrom[0].property).toBe('from');

    const badTo = await transformAndValidate({ to: '2026/10/31' });
    expect(badTo).toHaveLength(1);
    expect(badTo[0].property).toBe('to');

    const invalidDate = await transformAndValidate({ from: '2026-02-31' });
    expect(invalidDate).toHaveLength(1);
    expect(invalidDate[0].property).toBe('from');
  });

  it('rejects to before from', async () => {
    const errors = await transformAndValidate({
      from: '2026-10-15',
      to: '2026-10-10',
    });

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('to');
    expect(errors[0].constraints?.isNotBeforeFrom).toBe(
      'to must be on or after from',
    );
  });

  it('accepts to equal to from (single day selection)', async () => {
    const errors = await transformAndValidate({
      from: '2026-10-15',
      to: '2026-10-15',
    });

    expect(errors).toHaveLength(0);
  });

  it('rejects invalid provider type', async () => {
    const errors = await transformAndValidate({ type: 'BUS' });

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('type');
  });

  it('rejects invalid booking status', async () => {
    const errors = await transformAndValidate({ status: 'UNKNOWN_STATUS' });

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('status');
  });

  it('rejects invalid providerId (not a mongo id)', async () => {
    const errors = await transformAndValidate({ providerId: 'not-a-mongo-id' });

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('providerId');
  });

  it('rejects out-of-range pagination parameters', async () => {
    const pageZero = await transformAndValidate({ page: 0 });
    expect(pageZero).toHaveLength(1);
    expect(pageZero[0].property).toBe('page');

    const limitTooHigh = await transformAndValidate({ limit: 101 });
    expect(limitTooHigh).toHaveLength(1);
    expect(limitTooHigh[0].property).toBe('limit');
  });
});

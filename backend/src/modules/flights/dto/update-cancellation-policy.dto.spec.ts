import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { toCancellationPolicyResponse } from '../flights.service';
import {
  MAX_CANCELLATION_TIERS,
  UpdateCancellationPolicyDto,
} from './update-cancellation-policy.dto';

const fieldsOf = async (body: object) => {
  const errors = await validate(
    plainToInstance(UpdateCancellationPolicyDto, body),
    { whitelist: true, forbidNonWhitelisted: true },
  );
  return errors.map((error) => error.property);
};

describe('UpdateCancellationPolicyDto (FLT-09)', () => {
  it('accepts unique whole-day thresholds with refunds from 0 to 100, and an empty list', async () => {
    expect(
      await fieldsOf({
        cancellationTiers: [
          { daysBeforeDeparture: 0, refundPercent: 0 },
          { daysBeforeDeparture: 30, refundPercent: 100 },
        ],
      }),
    ).toEqual([]);
    expect(await fieldsOf({ cancellationTiers: [] })).toEqual([]);
  });

  it.each([
    ['missing', {}],
    [
      'repeated',
      [
        { daysBeforeDeparture: 2, refundPercent: 1 },
        { daysBeforeDeparture: 2, refundPercent: 2 },
      ],
    ],
    ['negative days', [{ daysBeforeDeparture: -1, refundPercent: 1 }]],
    ['fractional days', [{ daysBeforeDeparture: 0.5, refundPercent: 1 }]],
    ['refund over 100', [{ daysBeforeDeparture: 1, refundPercent: 101 }]],
    ['fractional refund', [{ daysBeforeDeparture: 1, refundPercent: 33.3 }]],
    [
      'too many tiers',
      Array.from({ length: MAX_CANCELLATION_TIERS + 1 }, (_, i) => ({
        daysBeforeDeparture: i,
        refundPercent: 10,
      })),
    ],
  ])('rejects %s', async (_label, tiers) => {
    const body = Array.isArray(tiers) ? { cancellationTiers: tiers } : tiers;
    expect(await fieldsOf(body)).toEqual(['cancellationTiers']);
  });
});

describe('toCancellationPolicyResponse (FLT-09)', () => {
  it('shows the stored hours as whole days before departure', () => {
    const updatedAt = new Date();
    expect(
      toCancellationPolicyResponse({
        version: 3,
        updatedAt,
        refundable: true,
        tiers: [
          { minHoursBefore: 168, refundPercent: 50, flatFeeMinor: 0 },
          { minHoursBefore: 0, refundPercent: 10, flatFeeMinor: 0 },
        ],
      }),
    ).toEqual({
      version: 3,
      updatedAt,
      cancellationTiers: [
        { daysBeforeDeparture: 7, refundPercent: 50 },
        { daysBeforeDeparture: 0, refundPercent: 10 },
      ],
    });
    expect(toCancellationPolicyResponse(null)).toBeNull();
  });
});

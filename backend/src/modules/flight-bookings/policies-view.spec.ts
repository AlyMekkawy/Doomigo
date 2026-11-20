import { toCancellationView } from './flight-checkout.service';

describe('toCancellationView (PAY-02, FLT-09)', () => {
  it('shows snapshotted tiers in days before departure', () => {
    expect(
      toCancellationView({
        version: 2,
        updatedAt: new Date(),
        refundable: true,
        tiers: [
          { minHoursBefore: 336, refundPercent: 100, flatFeeMinor: 0 },
          { minHoursBefore: 0, refundPercent: 20, flatFeeMinor: 0 },
        ],
      }),
    ).toEqual({
      refundable: true,
      tiers: [
        { daysBeforeDeparture: 14, refundPercent: 100 },
        { daysBeforeDeparture: 0, refundPercent: 20 },
      ],
    });
  });

  it('is non-refundable without a policy or without tiers ("if no tier applies, the refund is 0%")', () => {
    expect(toCancellationView(null)).toEqual({ refundable: false, tiers: [] });
    expect(toCancellationView(undefined)).toEqual({
      refundable: false,
      tiers: [],
    });
    expect(
      toCancellationView({
        version: 1,
        updatedAt: new Date(),
        refundable: false,
        tiers: [],
      }),
    ).toEqual({ refundable: false, tiers: [] });
  });
});

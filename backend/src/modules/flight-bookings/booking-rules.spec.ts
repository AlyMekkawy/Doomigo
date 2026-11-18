import {
  RefundInput,
  ageOn,
  bookingRefund,
  countPassengers,
  passengerTypeForAge,
  priceBooking,
  seatsNeeded,
  tierRefund,
} from './booking-rules';
import {
  PassengerType,
  PriceLineKind,
  TripDirection,
} from './flight-bookings.enums';

describe('booking rules (FLT-12, FLT-19)', () => {
  describe('ageOn', () => {
    it('counts the birthday on the day itself', () => {
      expect(ageOn('2014-06-15', '2026-06-15')).toBe(12);
      expect(ageOn('2014-06-15', '2026-06-14')).toBe(11);
      expect(ageOn('2014-06-15', '2026-06-16')).toBe(12);
    });

    it('handles a 29 February birthday in non-leap years', () => {
      expect(ageOn('2012-02-29', '2024-02-28')).toBe(11);
      expect(ageOn('2012-02-29', '2024-02-29')).toBe(12);
      expect(ageOn('2012-02-29', '2025-03-01')).toBe(13);
    });

    it('is 0 for a baby born that day', () => {
      expect(ageOn('2026-11-20', '2026-11-20')).toBe(0);
    });
  });

  // FLT-12(b): "adult (12+), child (2-11) and infant (<2)".
  describe('passengerTypeForAge', () => {
    it.each([
      [0, PassengerType.INFANT],
      [1, PassengerType.INFANT],
      [2, PassengerType.CHILD],
      [11, PassengerType.CHILD],
      [12, PassengerType.ADULT],
      [80, PassengerType.ADULT],
    ])('age %i is %s', (age, type) => {
      expect(passengerTypeForAge(age)).toBe(type);
    });
  });

  it('counts passengers by type, and seats exclude infants (FLT-12(b) "infants ... occupy no seat")', () => {
    const counts = countPassengers([
      { passengerType: PassengerType.ADULT },
      { passengerType: PassengerType.ADULT },
      { passengerType: PassengerType.CHILD },
      { passengerType: PassengerType.INFANT },
    ]);
    expect(counts).toEqual({ adults: 2, children: 1, infants: 1 });
    expect(seatsNeeded(counts)).toBe(3);
  });

  describe('priceBooking', () => {
    const outbound = {
      direction: TripDirection.OUTBOUND,
      fares: { adultMinor: 10000, childMinor: 10000, infantMinor: 1000 },
      currency: 'USD',
      extraBagPriceMinor: 2500,
    };
    const inbound = {
      direction: TripDirection.RETURN,
      fares: { adultMinor: 20005, childMinor: 20005, infantMinor: 2000 },
      currency: 'USD',
      extraBagPriceMinor: null,
    };

    it('charges the cabin fare per adult and child and the infant fare per infant, plus extra bags (FLT-19)', () => {
      const price = priceBooking(
        [outbound],
        { adults: 2, children: 1, infants: 1 },
        new Map([[TripDirection.OUTBOUND, 3]]),
      );

      expect(price.lines).toEqual([
        {
          kind: PriceLineKind.FARE,
          direction: TripDirection.OUTBOUND,
          passengerType: PassengerType.ADULT,
          unitMinor: 10000,
          quantity: 2,
          totalMinor: 20000,
        },
        {
          kind: PriceLineKind.FARE,
          direction: TripDirection.OUTBOUND,
          passengerType: PassengerType.CHILD,
          unitMinor: 10000,
          quantity: 1,
          totalMinor: 10000,
        },
        {
          kind: PriceLineKind.FARE,
          direction: TripDirection.OUTBOUND,
          passengerType: PassengerType.INFANT,
          unitMinor: 1000,
          quantity: 1,
          totalMinor: 1000,
        },
        {
          kind: PriceLineKind.EXTRA_BAG,
          direction: TripDirection.OUTBOUND,
          unitMinor: 2500,
          quantity: 3,
          totalMinor: 7500,
        },
      ]);
      expect(price).toMatchObject({ currency: 'USD', totalMinor: 38500 });
    });

    it('prices each segment of a round trip with its own fares, and the total is the sum of the lines', () => {
      const price = priceBooking(
        [outbound, inbound],
        { adults: 1, children: 0, infants: 0 },
        new Map(),
      );

      expect(
        price.lines.map((line) => [line.direction, line.totalMinor]),
      ).toEqual([
        [TripDirection.OUTBOUND, 10000],
        [TripDirection.RETURN, 20005],
      ]);
      expect(price.totalMinor).toBe(30005);
      expect(price.totalMinor).toBe(
        price.lines.reduce((sum, line) => sum + line.totalMinor, 0),
      );
    });

    it('leaves out passenger types with no passengers and segments without bags', () => {
      const price = priceBooking(
        [outbound],
        { adults: 1, children: 0, infants: 0 },
        new Map(),
      );
      expect(price.lines).toHaveLength(1);
      expect(price.lines[0].passengerType).toBe(PassengerType.ADULT);
    });

    it('refuses to mix currencies (every fare is in BOOKING_CURRENCY, GEN-12)', () => {
      expect(() =>
        priceBooking(
          [outbound, { ...inbound, currency: 'EUR' }],
          { adults: 1, children: 0, infants: 0 },
          new Map(),
        ),
      ).toThrow('mix currencies');
    });
  });

  // FLT-12(a): "cancelled as a whole using the outbound segment's tier" (SCHEMA.md §0.4 rule).
  describe('bookingRefund', () => {
    const now = new Date('2026-12-01T00:00:00.000Z');
    const hoursFromNow = (hours: number) =>
      new Date(now.getTime() + hours * 3_600_000);
    const OUTBOUND_AIRLINE = '672d2427a1b2c3d4e5f6a7b1';
    const RETURN_AIRLINE = '672d2427a1b2c3d4e5f6a7b2';
    const strictPolicy = {
      refundable: true,
      // Stored descending by minHoursBefore.
      tiers: [
        { minHoursBefore: 72, refundPercent: 100, flatFeeMinor: 0 },
        { minHoursBefore: 24, refundPercent: 50, flatFeeMinor: 2500 },
      ],
    };
    const generousPolicy = {
      refundable: true,
      tiers: [{ minHoursBefore: 0, refundPercent: 100, flatFeeMinor: 0 }],
    };
    const roundTrip = (
      outboundInHours: number,
      fields: Partial<RefundInput> = {},
    ): RefundInput => ({
      segments: [
        {
          direction: TripDirection.OUTBOUND,
          flightSnapshot: {
            airlineId: OUTBOUND_AIRLINE,
            departureUtc: hoursFromNow(outboundInHours),
          },
        },
        {
          direction: TripDirection.RETURN,
          flightSnapshot: {
            airlineId: RETURN_AIRLINE,
            departureUtc: hoursFromNow(outboundInHours + 24 * 7),
          },
        },
      ],
      policySnapshots: [
        { airlineId: OUTBOUND_AIRLINE, cancellationPolicy: strictPolicy },
        { airlineId: RETURN_AIRLINE, cancellationPolicy: generousPolicy },
      ],
      paidMinor: 100_000,
      now,
      ...fields,
    });

    it("refunds the whole booking with the outbound airline's tier, not the return's", () => {
      // 30h before the outbound: the outbound's 24h tier (50% - 25.00); the return airline
      // would refund 100%, and the return is a week away, but neither is used.
      expect(bookingRefund(roundTrip(30))).toEqual({
        refundMinor: 47_500,
        refundPercent: 50,
        matchedTierMinHours: 24,
        policyAirlineId: OUTBOUND_AIRLINE,
        hoursBefore: 30,
        flatFeeMinor: 2500,
        policyVersion: null,
      });
    });

    it('finds the OUTBOUND segment by direction, not by its position', () => {
      const input = roundTrip(30);
      input.segments.reverse();
      expect(bookingRefund(input).matchedTierMinHours).toBe(24);
      expect(bookingRefund(input).policyAirlineId).toBe(OUTBOUND_AIRLINE);
    });

    it('applies the same rule to a one-way booking', () => {
      const input = roundTrip(100);
      input.segments = input.segments.slice(0, 1);
      expect(bookingRefund(input)).toMatchObject({
        refundMinor: 100_000,
        refundPercent: 100,
        matchedTierMinHours: 72,
      });
    });

    it('uses the tier with the largest threshold not above the hours left (boundaries count)', () => {
      expect(bookingRefund(roundTrip(72)).matchedTierMinHours).toBe(72);
      expect(bookingRefund(roundTrip(71.99)).matchedTierMinHours).toBe(24);
      expect(bookingRefund(roundTrip(24)).matchedTierMinHours).toBe(24);
    });

    it('does not depend on the order the tiers are stored in', () => {
      const input = roundTrip(80, {
        policySnapshots: [
          {
            airlineId: OUTBOUND_AIRLINE,
            cancellationPolicy: {
              refundable: true,
              tiers: [...strictPolicy.tiers].reverse(),
            },
          },
        ],
      });
      expect(bookingRefund(input).matchedTierMinHours).toBe(72);
    });

    it('refunds nothing when no tier applies, even if the return airline would refund', () => {
      expect(bookingRefund(roundTrip(23))).toEqual({
        refundMinor: 0,
        refundPercent: 0,
        matchedTierMinHours: null,
        policyAirlineId: OUTBOUND_AIRLINE,
        hoursBefore: 23,
        flatFeeMinor: 0,
        policyVersion: null,
      });
    });

    it('reports the policy version and the hours left for the refund record (FLT-26, PAY-03)', () => {
      const input = roundTrip(100, {
        policySnapshots: [
          {
            airlineId: OUTBOUND_AIRLINE,
            cancellationPolicy: { ...strictPolicy, version: 4 },
          },
        ],
      });
      expect(bookingRefund(input)).toMatchObject({
        hoursBefore: 100,
        policyVersion: 4,
        flatFeeMinor: 0,
      });
      // A departed outbound: negative hours, no refund.
      expect(bookingRefund(roundTrip(-2))).toMatchObject({
        hoursBefore: -2,
        refundMinor: 0,
      });
    });

    it('refunds nothing for a non-refundable or missing outbound policy', () => {
      const notRefundable = roundTrip(100, {
        policySnapshots: [
          {
            airlineId: OUTBOUND_AIRLINE,
            cancellationPolicy: { ...strictPolicy, refundable: false },
          },
          { airlineId: RETURN_AIRLINE, cancellationPolicy: generousPolicy },
        ],
      });
      expect(bookingRefund(notRefundable).refundMinor).toBe(0);

      const noPolicy = roundTrip(100, {
        policySnapshots: [
          { airlineId: OUTBOUND_AIRLINE },
          { airlineId: RETURN_AIRLINE, cancellationPolicy: generousPolicy },
        ],
      });
      expect(bookingRefund(noPolicy).refundMinor).toBe(0);

      const noSnapshot = roundTrip(100, {
        policySnapshots: [
          { airlineId: RETURN_AIRLINE, cancellationPolicy: generousPolicy },
        ],
      });
      expect(bookingRefund(noSnapshot).refundMinor).toBe(0);
    });

    it('never refunds a negative amount when the flat fee exceeds the percentage', () => {
      expect(bookingRefund(roundTrip(30, { paidMinor: 4000 }))).toMatchObject({
        refundMinor: 0,
        refundPercent: 50,
        matchedTierMinHours: 24,
      });
    });

    it('rounds the percentage down to whole minor units', () => {
      expect(
        bookingRefund(roundTrip(30, { paidMinor: 10_001 })).refundMinor,
      ).toBe(5000 - 2500);
    });

    it('refunds nothing once the outbound has departed, even if the return has not', () => {
      expect(bookingRefund(roundTrip(-1)).refundMinor).toBe(0);
    });
  });
});

// SCHEMA.md §0.4, shared by FLT-26 and HTL-21.
describe('tierRefund (SCHEMA.md §0.4)', () => {
  // 100% from 72h, 50% from 24h (minus 5.00), nothing later.
  const policy = {
    refundable: true,
    version: 3,
    tiers: [
      { minHoursBefore: 24, refundPercent: 50, flatFeeMinor: 500 },
      { minHoursBefore: 72, refundPercent: 100, flatFeeMinor: 0 },
    ],
  };

  it.each([
    // [hours before, refund, matched tier]
    [100, 30000, 72],
    [72, 30000, 72],
    [71.99, 14500, 24],
    [24, 14500, 24],
    [23.99, 0, null],
    [0, 0, null],
  ])('%sh before -> %i (tier %s)', (hours, refundMinor, matched) => {
    expect(tierRefund(policy, hours, 30000)).toMatchObject({
      refundMinor,
      matchedTierMinHours: matched,
      policyVersion: 3,
    });
  });

  it('floors the percentage and never goes below 0 after the flat fee', () => {
    expect(tierRefund(policy, 30, 999).refundMinor).toBe(0);
    expect(tierRefund(policy, 30, 1001).refundMinor).toBe(0);
    expect(tierRefund(policy, 30, 1003).refundMinor).toBe(1);
  });

  it('refunds nothing without a policy, for a non-refundable one, or once passed', () => {
    expect(tierRefund(null, 100, 30000)).toEqual({
      refundMinor: 0,
      refundPercent: 0,
      matchedTierMinHours: null,
      flatFeeMinor: 0,
      policyVersion: null,
    });
    expect(
      tierRefund({ ...policy, refundable: false }, 100, 30000).refundMinor,
    ).toBe(0);
    expect(tierRefund(policy, -1, 30000).refundMinor).toBe(0);
  });
});

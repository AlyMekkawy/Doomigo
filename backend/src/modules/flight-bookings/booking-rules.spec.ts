import {
  ageOn,
  countPassengers,
  passengerTypeForAge,
  priceBooking,
  seatsNeeded,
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
});

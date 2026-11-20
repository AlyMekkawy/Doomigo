import { Types } from 'mongoose';

import { BookingStatus, CabinClass } from '../../common/enums/shared.enums';
import type { FlightForBooking } from '../flights/flights.service';
import { FlightStatus } from '../flights/flights.enums';
import {
  PassengerType,
  PriceLineKind,
  TripDirection,
  TripType,
} from './flight-bookings.enums';
import { planFlightChange } from './flight-change-rules';
import type { StoredBooking, StoredSegment } from './flight-checkout.service';

const HOUR = 3_600_000;
const now = new Date('2026-11-18T10:00:00Z');
const nile = new Types.ObjectId();
const gulf = new Types.ObjectId();

const flight = (
  fields: Partial<FlightForBooking> & { id: string },
): FlightForBooking => ({
  airline: {
    id: nile.toString(),
    name: 'Nile Air',
    code: 'NL',
    active: true,
    baggagePolicy: {
      extraBag: { priceMinor: 2000, maxExtraBagsPerPassenger: 2 },
    } as FlightForBooking['airline']['baggagePolicy'],
    cancellationPolicy: null,
  },
  flightNumber: 'NL100',
  originAirportId: 'CAI',
  destinationAirportId: 'DXB',
  originTimeZone: 'Africa/Cairo',
  destinationTimeZone: 'Asia/Dubai',
  departureLocal: '2026-11-25T10:00',
  arrivalLocal: '2026-11-25T16:00',
  departureLocalDate: '2026-11-25',
  departureUtc: new Date(now.getTime() + 7 * 24 * HOUR),
  arrivalUtc: new Date(now.getTime() + 7 * 24 * HOUR + 4 * HOUR),
  status: FlightStatus.SCHEDULED,
  cabins: [
    {
      id: new Types.ObjectId().toString(),
      cabinClass: CabinClass.ECONOMY,
      seatsAvailable: 10,
      fares: { adultMinor: 10000, childMinor: 10000, infantMinor: 1000 },
      currency: 'USD',
      freeBagCount: 1,
      maxWeightKgPerBag: 23,
    },
  ],
  ...fields,
});

const segmentOf = (
  f: FlightForBooking,
  direction: TripDirection,
): StoredSegment => ({
  direction,
  flightId: new Types.ObjectId(f.id),
  cabinId: new Types.ObjectId(f.cabins[0].id),
  cabinClass: f.cabins[0].cabinClass,
  flightSnapshot: {
    airlineId: new Types.ObjectId(f.airline.id),
    airlineName: f.airline.name,
    airlineCode: f.airline.code,
    flightNumber: f.flightNumber,
    originAirportId: f.originAirportId,
    originTimeZone: f.originTimeZone,
    destinationAirportId: f.destinationAirportId,
    destinationTimeZone: f.destinationTimeZone,
    departureUtc: f.departureUtc,
    arrivalUtc: f.arrivalUtc,
  },
});

describe('planFlightChange (FLT-27)', () => {
  const outbound = flight({ id: new Types.ObjectId().toString() });
  const inbound = flight({
    id: new Types.ObjectId().toString(),
    originAirportId: 'DXB',
    destinationAirportId: 'CAI',
    originTimeZone: 'Asia/Dubai',
    destinationTimeZone: 'Africa/Cairo',
    departureUtc: new Date(now.getTime() + 10 * 24 * HOUR),
    arrivalUtc: new Date(now.getTime() + 10 * 24 * HOUR + 4 * HOUR),
    departureLocalDate: '2026-11-28',
  });

  // A round trip for one adult (with one extra bag out) and one child; 100.00 a seat each way.
  const booking = (fields: Partial<StoredBooking> = {}): StoredBooking => ({
    _id: new Types.ObjectId(),
    userId: new Types.ObjectId(),
    tripType: TripType.ROUND_TRIP,
    segments: [
      segmentOf(outbound, TripDirection.OUTBOUND),
      segmentOf(inbound, TripDirection.RETURN),
    ],
    passengers: [
      {
        fullName: 'Adult One',
        passengerType: PassengerType.ADULT,
        dateOfBirth: '1990-05-17',
        documentNumber: 'A1234567',
        extraBags: [
          { direction: TripDirection.OUTBOUND, count: 1, weightKgPerBag: 20 },
        ],
      },
      {
        fullName: 'Child One',
        passengerType: PassengerType.CHILD,
        dateOfBirth: '2016-01-10',
        documentNumber: 'C1234567',
        extraBags: [],
      },
    ],
    passengerCounts: { adults: 1, children: 1, infants: 0 },
    priceSnapshot: {
      currency: 'USD',
      lines: [
        {
          kind: PriceLineKind.FARE,
          direction: TripDirection.OUTBOUND,
          passengerType: PassengerType.ADULT,
          unitMinor: 10000,
          quantity: 1,
          totalMinor: 10000,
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
          kind: PriceLineKind.EXTRA_BAG,
          direction: TripDirection.OUTBOUND,
          unitMinor: 1500,
          quantity: 1,
          totalMinor: 1500,
        },
        {
          kind: PriceLineKind.FARE,
          direction: TripDirection.RETURN,
          passengerType: PassengerType.ADULT,
          unitMinor: 10000,
          quantity: 1,
          totalMinor: 10000,
        },
        {
          kind: PriceLineKind.FARE,
          direction: TripDirection.RETURN,
          passengerType: PassengerType.CHILD,
          unitMinor: 10000,
          quantity: 1,
          totalMinor: 10000,
        },
      ],
      totalMinor: 41500,
    },
    status: BookingStatus.CONFIRMED,
    holdExpiresAt: null,
    policySnapshots: [{ airlineId: nile, airlineName: 'Nile Air (booked)' }],
    createdAt: now,
    ...fields,
  });

  const replacement = (fields: Partial<FlightForBooking> = {}) =>
    flight({
      id: new Types.ObjectId().toString(),
      departureUtc: new Date(now.getTime() + 8 * 24 * HOUR),
      arrivalUtc: new Date(now.getTime() + 8 * 24 * HOUR + 4 * HOUR),
      departureLocalDate: '2026-11-26',
      ...fields,
    });

  const plan = (
    newFlight: FlightForBooking,
    direction = TripDirection.OUTBOUND,
    stored = booking(),
  ) =>
    planFlightChange({
      booking: stored,
      direction,
      newFlightId: newFlight.id,
      flights: new Map([
        [outbound.id, outbound],
        [inbound.id, inbound],
        [newFlight.id, newFlight],
      ]),
      now,
    });

  const errorOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return (
        error as { getResponse: () => Record<string, unknown> }
      ).getResponse();
    }
    throw new Error('expected an error');
  };

  it("prices the new flight as a new booking of it (its fares and its airline's bag price now) and keeps the other flight's price", () => {
    const cheaper = replacement({
      cabins: [
        {
          ...outbound.cabins[0],
          id: new Types.ObjectId().toString(),
          fares: { adultMinor: 8000, childMinor: 7000, infantMinor: 800 },
        },
      ],
    });

    const result = plan(cheaper);

    // Old outbound: 100 + 100 + 15 (the bag as booked); new: 80 + 70 + 20 (today's bag price).
    expect(result.oldLegMinor).toBe(21500);
    expect(result.newLegMinor).toBe(17000);
    expect(result.differenceMinor).toBe(-4500);
    expect(result.newPrice.totalMinor).toBe(37000);
    expect(result.newPrice.lines.map((line) => line.direction)).toEqual([
      TripDirection.OUTBOUND,
      TripDirection.OUTBOUND,
      TripDirection.OUTBOUND,
      TripDirection.RETURN,
      TripDirection.RETURN,
    ]);
    expect(result.seats).toBe(2);
    expect(result.airlineChanged).toBe(false);
    expect(result.to).toMatchObject({
      direction: TripDirection.OUTBOUND,
      cabinClass: CabinClass.ECONOMY,
      fareSnapshot: { adultMinor: 8000, childMinor: 7000, currency: 'USD' },
    });
    expect(result.to.flightId.toString()).toBe(cheaper.id);
    // The same airline keeps the policies it was booked under.
    expect(result.newPolicySnapshots).toEqual([
      { airlineId: nile, airlineName: 'Nile Air (booked)' },
    ]);
  });

  it('holds a higher fare 10 minutes, never past either departure', () => {
    const soon = replacement({
      departureUtc: new Date(now.getTime() + 5 * 60_000),
      arrivalUtc: new Date(now.getTime() + 4 * HOUR),
    });

    expect(plan(replacement()).holdExpiresAt).toEqual(
      new Date(now.getTime() + 10 * 60_000),
    );
    expect(plan(soon).holdExpiresAt).toEqual(soon.departureUtc);
  });

  it("snapshots another airline's policies as they are now, in place of the replaced airline's", () => {
    const gulfFlight = replacement({
      airline: {
        id: gulf.toString(),
        name: 'Gulf Wings',
        code: 'GW',
        active: true,
        baggagePolicy: {
          extraBag: { priceMinor: 3000, maxExtraBagsPerPassenger: 1 },
        } as FlightForBooking['airline']['baggagePolicy'],
        cancellationPolicy: null,
      },
    });
    const oneWay = booking({
      tripType: TripType.ONE_WAY,
      segments: [segmentOf(outbound, TripDirection.OUTBOUND)],
    });

    const result = plan(gulfFlight, TripDirection.OUTBOUND, oneWay);

    expect(result.airlineChanged).toBe(true);
    expect(result.newPolicySnapshots).toHaveLength(1);
    expect(result.newPolicySnapshots[0]).toMatchObject({
      airlineName: 'Gulf Wings',
      baggagePolicy: { extraBag: { priceMinor: 3000 } },
    });
    expect(result.newPolicySnapshots[0].airlineId.toString()).toBe(
      gulf.toString(),
    );
  });

  it('refuses another route, another cabin class, the same flight, and a booking that is not Confirmed', () => {
    expect(
      errorOf(() => plan(replacement({ destinationAirportId: 'JED' }))),
    ).toMatchObject({
      details: { flightId: [expect.stringMatching(/same route/)] },
    });
    expect(
      errorOf(() =>
        plan(
          replacement({
            cabins: [
              { ...outbound.cabins[0], cabinClass: CabinClass.BUSINESS },
            ],
          }),
        ),
      ),
    ).toMatchObject({
      details: { flightId: [expect.stringMatching(/ECONOMY/)] },
    });
    expect(errorOf(() => plan(outbound))).toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(
      errorOf(() =>
        plan(
          replacement(),
          TripDirection.OUTBOUND,
          booking({ status: BookingStatus.CANCELLED }),
        ),
      ),
    ).toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });

  it('refuses a new flight that is not bookable, and a flight that already departed or was cancelled', () => {
    expect(
      errorOf(() => plan(replacement({ status: FlightStatus.CANCELLED }))),
    ).toMatchObject({ code: 'FLIGHT_NOT_BOOKABLE' });
    expect(
      errorOf(() =>
        plan(
          replacement({
            airline: { ...outbound.airline, active: false },
          }),
        ),
      ),
    ).toMatchObject({ code: 'NOT_FOUND' });

    const departed = booking({
      segments: [
        {
          ...segmentOf(outbound, TripDirection.OUTBOUND),
          flightSnapshot: {
            ...segmentOf(outbound, TripDirection.OUTBOUND).flightSnapshot,
            departureUtc: new Date(now.getTime() - HOUR),
          },
        },
        segmentOf(inbound, TripDirection.RETURN),
      ],
    });
    expect(
      errorOf(() =>
        planFlightChange({
          booking: departed,
          direction: TripDirection.OUTBOUND,
          newFlightId: 'x',
          flights: new Map(),
          now,
        }),
      ),
    ).toMatchObject({ code: 'FLIGHT_DEPARTED' });
    expect(
      errorOf(() =>
        planFlightChange({
          booking: booking(),
          direction: TripDirection.RETURN,
          newFlightId: 'x',
          flights: new Map([
            [outbound.id, { ...outbound, status: FlightStatus.CANCELLED }],
          ]),
          now,
        }),
      ),
    ).toMatchObject({ code: 'FLIGHT_CANCELLED_BY_AIRLINE' });
  });

  it('keeps a round trip in order: the return departs after the outbound arrives', () => {
    const afterReturn = replacement({
      departureUtc: new Date(inbound.departureUtc.getTime() + HOUR),
      arrivalUtc: new Date(inbound.departureUtc.getTime() + 5 * HOUR),
    });
    const beforeOutbound = flight({
      id: new Types.ObjectId().toString(),
      originAirportId: 'DXB',
      destinationAirportId: 'CAI',
      departureUtc: new Date(outbound.arrivalUtc.getTime() - HOUR),
      arrivalUtc: new Date(outbound.arrivalUtc.getTime() + 3 * HOUR),
    });

    expect(errorOf(() => plan(afterReturn))).toMatchObject({
      details: { flightId: [expect.stringMatching(/return flight/)] },
    });
    expect(
      errorOf(() => plan(beforeOutbound, TripDirection.RETURN)),
    ).toMatchObject({
      details: { flightId: [expect.stringMatching(/return flight/)] },
    });
  });

  it('refuses an outbound date on which a passenger would be another type (FLT-12(b))', () => {
    // The child turns 12 on 2028-01-10.
    const turnsAdult = replacement({ departureLocalDate: '2028-01-11' });

    expect(errorOf(() => plan(turnsAdult))).toMatchObject({
      details: {
        flightId: [expect.stringMatching(/Child One would not be child/)],
      },
    });
  });

  it("refuses extra bags the new airline or cabin doesn't allow", () => {
    const noBags = replacement({
      airline: { ...outbound.airline, baggagePolicy: null },
    });
    const lightBags = replacement({
      cabins: [{ ...outbound.cabins[0], maxWeightKgPerBag: 15 }],
    });

    expect(errorOf(() => plan(noBags))).toMatchObject({
      details: {
        flightId: [expect.stringMatching(/does not allow the extra bags/)],
      },
    });
    expect(errorOf(() => plan(lightBags))).toMatchObject({
      details: { flightId: [expect.stringMatching(/at most 15 kg/)] },
    });
    // The return has no bags: any airline will do.
    expect(() =>
      plan(
        flight({
          id: new Types.ObjectId().toString(),
          originAirportId: 'DXB',
          destinationAirportId: 'CAI',
          departureUtc: new Date(inbound.departureUtc.getTime() + HOUR),
          arrivalUtc: new Date(inbound.arrivalUtc.getTime() + HOUR),
          airline: { ...outbound.airline, baggagePolicy: null },
        }),
        TripDirection.RETURN,
      ),
    ).not.toThrow();
  });
});

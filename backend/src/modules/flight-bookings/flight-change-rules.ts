import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';

import { BookingStatus } from '../../common/enums/shared.enums';
import { FLIGHT_HOLD_MINUTES } from '../../config/business.constants';
import type { FlightForBooking } from '../flights/flights.service';
import { FlightStatus } from '../flights/flights.enums';
import {
  PriceValue,
  ageOn,
  passengerTypeForAge,
  priceBooking,
  seatsNeeded,
} from './booking-rules';
import { TripDirection } from './flight-bookings.enums';
import type { StoredBooking, StoredSegment } from './flight-checkout.service';

// FLT-27: "change a Confirmed flight booking's date or flight (same route and cabin), paying any
// fare difference via Stripe or receiving a refund of a lower fare, subject to seat
// availability". The checks and the price of one change, without any I/O: the quote (GET) and the
// change itself (PATCH, inside its transaction) both run them on the flights as they are now.

const MS_PER_MINUTE = 60_000;

const fieldError = (field: string, message: string) =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { [field]: [message] },
  });

const conflict = (code: string, message: string) =>
  new ConflictException({ statusCode: HttpStatus.CONFLICT, code, message });

// An unknown flight and one whose airline is deactivated look the same (ACC-15).
const flightNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Flight not found',
  });

// A booking's airline policies after the change: one per airline still on it.
export type PolicySnapshots = NonNullable<StoredBooking['policySnapshots']>;

// What a change does, once validated.
export interface FlightChangePlan {
  segmentIndex: number;
  direction: TripDirection;
  // The booking's segment being replaced, and its replacement (snapshotted from the new flight).
  from: StoredSegment;
  to: StoredSegment;
  newFlight: FlightForBooking;
  newCabin: FlightForBooking['cabins'][number];
  seats: number;
  oldLegMinor: number;
  newLegMinor: number;
  differenceMinor: number;
  newPrice: PriceValue;
  newPolicySnapshots: PolicySnapshots;
  // PAY-02: the new flight's airline is not the replaced flight's, so its policies must be
  // accepted before the change.
  airlineChanged: boolean;
  // FLT-22: when a change that costs more stops holding the new seats.
  holdExpiresAt: Date;
}

export interface FlightChangeInput {
  booking: StoredBooking;
  direction: TripDirection;
  newFlightId: string;
  // The flights as they are now: the new one and the booking's own (for live departures and
  // airline cancellations). Read with findFlightsForBooking.
  flights: Map<string, FlightForBooking>;
  now: Date;
}

const legTotal = (price: PriceValue, direction: TripDirection): number =>
  price.lines
    .filter((line) => line.direction === direction)
    .reduce((sum, line) => sum + line.totalMinor, 0);

// The live times of a booked flight, or its snapshot when it can no longer be read.
const timesOf = (
  segment: StoredSegment,
  flights: Map<string, FlightForBooking>,
): { departureUtc: Date; arrivalUtc: Date } =>
  flights.get(segment.flightId.toString()) ?? segment.flightSnapshot;

export const planFlightChange = ({
  booking,
  direction,
  newFlightId,
  flights,
  now,
}: FlightChangeInput): FlightChangePlan => {
  // GEN-11: only a Confirmed booking is changed (it stays Confirmed).
  if (booking.status !== BookingStatus.CONFIRMED) {
    throw conflict(
      'INVALID_STATE_TRANSITION',
      `Only a Confirmed booking can be changed; this one is ${booking.status}`,
    );
  }
  const segmentIndex = booking.segments.findIndex(
    (segment) => segment.direction === direction,
  );
  if (segmentIndex === -1) {
    throw fieldError('direction', `This booking has no ${direction} flight`);
  }
  const from = booking.segments[segmentIndex];

  // FLT-06 cancels and refunds a booking whose flight the airline cancelled: never changed.
  if (
    booking.segments.some(
      (segment) =>
        flights.get(segment.flightId.toString())?.status ===
        FlightStatus.CANCELLED,
    )
  ) {
    throw conflict(
      'FLIGHT_CANCELLED_BY_AIRLINE',
      'The airline cancelled a flight of this booking: it is cancelled and refunded in full automatically',
    );
  }
  const fromTimes = timesOf(from, flights);
  if (fromTimes.departureUtc.getTime() <= now.getTime()) {
    throw conflict(
      'FLIGHT_DEPARTED',
      'This flight has departed: it can no longer be changed',
    );
  }

  // The new flight: bookable now (FLT-30, ACC-15), on the same route, with the same cabin.
  const newFlight = flights.get(newFlightId);
  if (!newFlight || !newFlight.airline.active) throw flightNotFound();
  if (newFlight.id === from.flightId.toString()) {
    throw fieldError('flightId', 'The booking is already on this flight');
  }
  if (
    newFlight.status !== FlightStatus.SCHEDULED ||
    newFlight.departureUtc.getTime() <= now.getTime()
  ) {
    throw conflict(
      'FLIGHT_NOT_BOOKABLE',
      'This flight can no longer be booked (it is not Scheduled or has departed)',
    );
  }
  if (
    newFlight.originAirportId !== from.flightSnapshot.originAirportId ||
    newFlight.destinationAirportId !== from.flightSnapshot.destinationAirportId
  ) {
    throw fieldError(
      'flightId',
      `The new flight must fly the same route (${from.flightSnapshot.originAirportId} to ${from.flightSnapshot.destinationAirportId})`,
    );
  }
  const newCabin = newFlight.cabins.find(
    (cabin) => cabin.cabinClass === from.cabinClass,
  );
  if (!newCabin) {
    throw fieldError(
      'flightId',
      `The new flight has no ${from.cabinClass} cabin (the cabin cannot change)`,
    );
  }

  // FLT-12(a): a round trip keeps its order: the return departs after the outbound arrives.
  const other = booking.segments.find((segment) => segment !== from);
  if (other) {
    const otherTimes = timesOf(other, flights);
    const ordered =
      direction === TripDirection.OUTBOUND
        ? otherTimes.departureUtc.getTime() > newFlight.arrivalUtc.getTime()
        : newFlight.departureUtc.getTime() > otherTimes.arrivalUtc.getTime();
    if (!ordered) {
      throw fieldError(
        'flightId',
        'The return flight must depart after the outbound flight arrives',
      );
    }
  }

  // FLT-12(b): passenger types are fixed by age on the first departure's local date. Moving the
  // outbound must not make one of them another type (an infant turning 2 would need a seat):
  // then the trip has to be booked again.
  if (direction === TripDirection.OUTBOUND) {
    const date = newFlight.departureLocalDate;
    booking.passengers.forEach((passenger) => {
      const expected =
        passenger.dateOfBirth > date
          ? null
          : passengerTypeForAge(ageOn(passenger.dateOfBirth, date));
      if (expected !== passenger.passengerType) {
        throw fieldError(
          'flightId',
          `On ${date} ${passenger.fullName} would not be ${passenger.passengerType.toLowerCase()} any more; book this trip again instead`,
        );
      }
    });
  }

  // FLT-19 / FLT-08: the extra bags on this flight must be allowed by the new airline and cabin.
  // They are never dropped silently.
  const bagPolicy = newFlight.airline.baggagePolicy?.extraBag ?? null;
  let bags = 0;
  booking.passengers.forEach((passenger) => {
    for (const entry of passenger.extraBags) {
      if (entry.direction !== direction) continue;
      const max = bagPolicy?.maxExtraBagsPerPassenger ?? 0;
      if (entry.count > max) {
        throw fieldError(
          'flightId',
          max === 0
            ? `${newFlight.airline.name} does not allow the extra bags ${passenger.fullName} has on this flight`
            : `${newFlight.airline.name} allows at most ${max} extra bag(s) per passenger; ${passenger.fullName} has ${entry.count}`,
        );
      }
      if (entry.weightKgPerBag > newCabin.maxWeightKgPerBag) {
        throw fieldError(
          'flightId',
          `Each extra bag can weigh at most ${newCabin.maxWeightKgPerBag} kg on the new flight; ${passenger.fullName}'s weigh ${entry.weightKgPerBag} kg`,
        );
      }
      bags += entry.count;
    }
  });

  // The new flight is priced as a new booking of that flight: its cabin's fares and its airline's
  // extra-bag price now (FLT-12(b), FLT-08). The other flight keeps the price it was booked at.
  const leg = priceBooking(
    [
      {
        direction,
        fares: newCabin.fares,
        currency: newCabin.currency,
        extraBagPriceMinor: bagPolicy?.priceMinor ?? null,
      },
    ],
    booking.passengerCounts,
    new Map([[direction, bags]]),
  );
  if (leg.currency !== booking.priceSnapshot.currency) {
    // PAY-04: one platform currency; a mismatch means inconsistent data.
    throw new Error('A flight change cannot change the booking currency');
  }
  const keptLines = booking.priceSnapshot.lines.filter(
    (line) => line.direction !== direction,
  );
  const lines =
    direction === TripDirection.OUTBOUND
      ? [...leg.lines, ...keptLines]
      : [...keptLines, ...leg.lines];
  const newPrice: PriceValue = {
    currency: booking.priceSnapshot.currency,
    lines,
    totalMinor: lines.reduce((sum, line) => sum + line.totalMinor, 0),
  };
  const oldLegMinor = legTotal(booking.priceSnapshot, direction);
  const newLegMinor = leg.totalMinor;

  const to: StoredSegment = {
    direction,
    flightId: new Types.ObjectId(newFlight.id),
    cabinId: new Types.ObjectId(newCabin.id),
    cabinClass: newCabin.cabinClass,
    flightSnapshot: {
      airlineId: new Types.ObjectId(newFlight.airline.id),
      airlineName: newFlight.airline.name,
      airlineCode: newFlight.airline.code,
      flightNumber: newFlight.flightNumber,
      originAirportId: newFlight.originAirportId,
      originCode: newFlight.originAirportId,
      originTimeZone: newFlight.originTimeZone,
      destinationAirportId: newFlight.destinationAirportId,
      destinationCode: newFlight.destinationAirportId,
      destinationTimeZone: newFlight.destinationTimeZone,
      departureUtc: newFlight.departureUtc,
      arrivalUtc: newFlight.arrivalUtc,
    },
    fareSnapshot: { ...newCabin.fares, currency: newCabin.currency },
  };

  // PAY-02 / FLT-09: one policy snapshot per airline still on the booking. An airline it already
  // had keeps the snapshot it was booked under; a new one is snapshotted as it is now (the
  // traveler accepts it with the change). FLT-26 refunds then follow the outbound airline's.
  const segmentsAfter = booking.segments.map((segment, index) =>
    index === segmentIndex ? to : segment,
  );
  const existing = booking.policySnapshots ?? [];
  const newPolicySnapshots: PolicySnapshots = [];
  for (const segment of segmentsAfter) {
    const airlineId = segment.flightSnapshot.airlineId.toString();
    if (
      newPolicySnapshots.some((each) => each.airlineId.toString() === airlineId)
    )
      continue;
    const kept = existing.find(
      (each) => each.airlineId.toString() === airlineId,
    );
    newPolicySnapshots.push(
      kept ?? {
        airlineId: new Types.ObjectId(newFlight.airline.id),
        airlineName: newFlight.airline.name,
        ...(newFlight.airline.baggagePolicy && {
          baggagePolicy: newFlight.airline.baggagePolicy,
        }),
        ...(newFlight.airline.cancellationPolicy && {
          cancellationPolicy: newFlight.airline.cancellationPolicy,
        }),
      },
    );
  }

  return {
    segmentIndex,
    direction,
    from,
    to,
    newFlight,
    newCabin,
    seats: seatsNeeded(booking.passengerCounts),
    oldLegMinor,
    newLegMinor,
    differenceMinor: newLegMinor - oldLegMinor,
    newPrice,
    newPolicySnapshots,
    airlineChanged:
      newFlight.airline.id !== from.flightSnapshot.airlineId.toString(),
    // "held for 10 minutes" (FLT-22), but never past either flight's departure: a departed flight
    // can neither be booked (FLT-30) nor be changed away from.
    holdExpiresAt: new Date(
      Math.min(
        now.getTime() + FLIGHT_HOLD_MINUTES * MS_PER_MINUTE,
        newFlight.departureUtc.getTime(),
        fromTimes.departureUtc.getTime(),
      ),
    ),
  };
};

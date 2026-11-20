// Pure booking rules (no database), shared by the FLT-21 summary and the FLT-22 booking.
import {
  ADULT_MIN_AGE,
  CHILD_MIN_AGE,
  INFANTS_OCCUPY_SEAT,
} from '../../config/business.constants';
import {
  PassengerType,
  PriceLineKind,
  TripDirection,
} from './flight-bookings.enums';

// Age in whole years on a date (both YYYY-MM-DD): the birthday counts on the day itself.
export const ageOn = (dateOfBirth: string, onDate: string): number => {
  const years = Number(onDate.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  return onDate.slice(5) < dateOfBirth.slice(5) ? years - 1 : years;
};

// FLT-12(b): "adult (12+), child (2-11) and infant (<2)".
export const passengerTypeForAge = (age: number): PassengerType => {
  if (age >= ADULT_MIN_AGE) return PassengerType.ADULT;
  return age >= CHILD_MIN_AGE ? PassengerType.CHILD : PassengerType.INFANT;
};

export interface PassengerCountsValue {
  adults: number;
  children: number;
  infants: number;
}

export const countPassengers = (
  passengers: { passengerType: PassengerType }[],
): PassengerCountsValue => ({
  adults: passengers.filter((p) => p.passengerType === PassengerType.ADULT)
    .length,
  children: passengers.filter((p) => p.passengerType === PassengerType.CHILD)
    .length,
  infants: passengers.filter((p) => p.passengerType === PassengerType.INFANT)
    .length,
});

// FLT-12(b): "adults and children ... occupy a seat, infants ... occupy no seat". The same
// constant as FLT-11 search uses (flights.service.ts), so what search shows can always be booked;
// it is false, as FLT-12(b) requires (pinned by flights.search.spec.ts).
export const seatsNeeded = (counts: PassengerCountsValue): number =>
  counts.adults + counts.children + (INFANTS_OCCUPY_SEAT ? counts.infants : 0);

export interface SegmentPricing {
  direction: TripDirection;
  fares: { adultMinor: number; childMinor: number; infantMinor: number };
  currency: string;
  // FLT-08: the price of one extra bag on this segment's airline (null: no policy, no bags).
  extraBagPriceMinor: number | null;
}

export interface PriceLineValue {
  kind: PriceLineKind;
  direction: TripDirection;
  passengerType?: PassengerType;
  unitMinor: number;
  quantity: number;
  totalMinor: number;
}

export interface PriceValue {
  currency: string;
  lines: PriceLineValue[];
  totalMinor: number;
}

// FLT-12(b) fares and FLT-19 "any baggage fee added to the booking total". Per segment: one
// FARE line per passenger type present (the cabin's stored fares: adults and children pay the
// cabin fare, infants 10% of it, FLT-04), then one EXTRA_BAG line for all its extra bags.
export const priceBooking = (
  segments: SegmentPricing[],
  counts: PassengerCountsValue,
  extraBagsByDirection: Map<TripDirection, number>,
): PriceValue => {
  const lines: PriceLineValue[] = [];
  for (const segment of segments) {
    const fares: [PassengerType, number, number][] = [
      [PassengerType.ADULT, segment.fares.adultMinor, counts.adults],
      [PassengerType.CHILD, segment.fares.childMinor, counts.children],
      [PassengerType.INFANT, segment.fares.infantMinor, counts.infants],
    ];
    for (const [passengerType, unitMinor, quantity] of fares) {
      if (quantity === 0) continue;
      lines.push({
        kind: PriceLineKind.FARE,
        direction: segment.direction,
        passengerType,
        unitMinor,
        quantity,
        totalMinor: unitMinor * quantity,
      });
    }
    const bags = extraBagsByDirection.get(segment.direction) ?? 0;
    if (bags > 0 && segment.extraBagPriceMinor !== null) {
      lines.push({
        kind: PriceLineKind.EXTRA_BAG,
        direction: segment.direction,
        unitMinor: segment.extraBagPriceMinor,
        quantity: bags,
        totalMinor: segment.extraBagPriceMinor * bags,
      });
    }
  }
  const currencies = new Set(segments.map((segment) => segment.currency));
  if (currencies.size !== 1) {
    // Every fare is in BOOKING_CURRENCY (GEN-12), so this means inconsistent data.
    throw new Error('A booking cannot mix currencies');
  }
  return {
    currency: segments[0].currency,
    lines,
    totalMinor: lines.reduce((sum, line) => sum + line.totalMinor, 0),
  };
};

// ---------- Cancellation refund (FLT-12(a), FLT-09, SCHEMA.md §0.4) ----------

const MS_PER_HOUR = 3_600_000;

// The parts of a cancellation policy the refund rule reads (CancellationPolicy schema).
export interface CancellationPolicyValue {
  refundable: boolean;
  // FLT-09: incremented on every change; recorded with a refund (PAY-03 appliedPolicy).
  version?: number;
  tiers: {
    minHoursBefore: number;
    refundPercent: number;
    flatFeeMinor: number;
  }[];
}

// What the SCHEMA.md §0.4 rule gives for a policy, the hours left and the amount paid.
export interface TierRefundValue {
  refundMinor: number;
  refundPercent: number;
  // The tier applied, or null when none applies (no policy, not refundable, too late).
  matchedTierMinHours: number | null;
  // The matched tier's flat fee (0 when none), and the policy's version (null: none).
  flatFeeMinor: number;
  policyVersion: number | null;
}

// SCHEMA.md §0.4, shared by flights (FLT-09, FLT-26) and hotels (HTL-10, HTL-21): the tier with
// the largest minHoursBefore <= hoursBefore applies (none: no refund); refund =
// max(0, floor(paid * refundPercent / 100) - flatFeeMinor). No policy, a non-refundable one, or
// a negative hoursBefore (the departure or check-in has passed) refunds nothing.
export const tierRefund = (
  policy: CancellationPolicyValue | null | undefined,
  hoursBefore: number,
  paidMinor: number,
): TierRefundValue => {
  const none: TierRefundValue = {
    refundMinor: 0,
    refundPercent: 0,
    matchedTierMinHours: null,
    flatFeeMinor: 0,
    policyVersion: policy?.version ?? null,
  };
  if (!policy || !policy.refundable || hoursBefore < 0) return none;

  const tier = policy.tiers
    .filter((each) => each.minHoursBefore <= hoursBefore)
    .reduce<CancellationPolicyValue['tiers'][number] | undefined>(
      (best, each) =>
        best === undefined || each.minHoursBefore > best.minHoursBefore
          ? each
          : best,
      undefined,
    );
  if (!tier) return none;

  return {
    refundMinor: Math.max(
      0,
      Math.floor((paidMinor * tier.refundPercent) / 100) - tier.flatFeeMinor,
    ),
    refundPercent: tier.refundPercent,
    matchedTierMinHours: tier.minHoursBefore,
    flatFeeMinor: tier.flatFeeMinor,
    policyVersion: policy.version ?? null,
  };
};

export interface RefundInput {
  segments: {
    direction: TripDirection;
    flightSnapshot: { airlineId: { toString(): string }; departureUtc: Date };
  }[];
  // One entry per distinct airline, as written on the booking (the policies it was booked under).
  policySnapshots: {
    airlineId: { toString(): string };
    cancellationPolicy?: CancellationPolicyValue | null;
  }[];
  // What the user paid for the whole booking (both segments, every line).
  paidMinor: number;
  now: Date;
}

export interface RefundValue {
  refundMinor: number;
  refundPercent: number;
  // The tier applied, or null when none applies (no policy, not refundable, too late, departed).
  matchedTierMinHours: number | null;
  // The airline whose tiers were used: always the outbound segment's.
  policyAirlineId: string;
  // FLT-26 / PAY-03 appliedPolicy: the hours left before the outbound departure (negative once
  // departed), the matched tier's flat fee (0 when none), and the policy's version (null: none).
  hoursBefore: number;
  flatFeeMinor: number;
  policyVersion: number | null;
}

// FLT-12(a): a booking (one-way or round trip) is "cancelled as a whole using the outbound
// segment's tier". The refund covers the whole amount paid and is computed from the outbound
// airline's snapshotted policy and the time left before the outbound departure; the return
// segment's airline and departure are never used. SCHEMA.md §0.4 rule: h = hours until the
// outbound departure; the tier with the largest minHoursBefore <= h applies (none: no refund);
// refund = max(0, floor(paid * refundPercent / 100) - flatFeeMinor). A departed outbound refunds
// nothing (FLT-26 blocks that cancellation anyway). Called by FLT-26 user cancellation.
export const bookingRefund = (input: RefundInput): RefundValue => {
  const outbound = input.segments.find(
    (segment) => segment.direction === TripDirection.OUTBOUND,
  );
  if (!outbound) {
    throw new Error('A flight booking always has an OUTBOUND segment');
  }
  const policyAirlineId = outbound.flightSnapshot.airlineId.toString();
  const policy = input.policySnapshots.find(
    (snapshot) => snapshot.airlineId.toString() === policyAirlineId,
  )?.cancellationPolicy;
  const hoursBefore =
    (outbound.flightSnapshot.departureUtc.getTime() - input.now.getTime()) /
    MS_PER_HOUR;
  return {
    ...tierRefund(policy, hoursBefore, input.paidMinor),
    policyAirlineId,
    hoursBefore,
  };
};

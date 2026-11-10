import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import {
  BookingStatus,
  CabinClass,
  PaymentStatus,
} from '../../../common/enums/shared.enums';
import {
  BaggagePolicy,
  BaggagePolicySchema,
} from '../../../common/schemas/baggage-policy.schema';
import {
  CancellationPolicy,
  CancellationPolicySchema,
} from '../../../common/schemas/cancellation-policy.schema';
import { bookingLifecyclePlugin } from '../../../common/booking/booking-lifecycle';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  CURRENCY_REGEX,
  calendarDateValidator,
  integerValidator,
  isTimeZone,
  timeZoneValidator,
} from '../../../common/schemas/schema.validators';
import {
  ADULT_MIN_AGE,
  CHILD_MIN_AGE,
} from '../../../config/business.constants';
import {
  FlightCancelledBy,
  PassengerType,
  PriceLineKind,
  TripDirection,
  TripType,
} from '../flight-bookings.enums';
import {
  PassengerCounts,
  PassengerCountsSchema,
} from './passenger-counts.schema';


@Schema({ _id: false })
export class FlightSnapshot {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Airline', required: true })
  airlineId: Types.ObjectId;

  @Prop({ type: String, required: true })
  airlineName: string;

  @Prop({ type: String, required: true })
  airlineCode: string;

  @Prop({ type: String, required: true })
  flightNumber: string;

  @Prop({ type: String, ref: 'Airport', required: true })
  originAirportId: string;

  @Prop({ type: String, required: true })
  originCode: string;

  @Prop({ type: String, required: true, validate: timeZoneValidator })
  originTimeZone: string;

  @Prop({ type: String, ref: 'Airport', required: true })
  destinationAirportId: string;

  @Prop({ type: String, required: true })
  destinationCode: string;

  @Prop({ type: String, required: true, validate: timeZoneValidator })
  destinationTimeZone: string;

  @Prop({ type: Date, required: true })
  departureUtc: Date;

  @Prop({ type: Date, required: true })
  arrivalUtc: Date;
}

export const FlightSnapshotSchema =
  SchemaFactory.createForClass(FlightSnapshot);

@Schema({ _id: false })
export class FareSnapshot {
  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  adultMinor: number;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  childMinor: number;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  infantMinor: number;

  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;
}

export const FareSnapshotSchema = SchemaFactory.createForClass(FareSnapshot);

@Schema({ _id: false })
export class Segment {
  @Prop({ type: String, enum: Object.values(TripDirection), required: true })
  direction: TripDirection;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Flight', required: true })
  flightId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  cabinId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(CabinClass), required: true })
  cabinClass: CabinClass;

  @Prop({ type: FlightSnapshotSchema, required: true })
  flightSnapshot: FlightSnapshot;

  @Prop({ type: FareSnapshotSchema, required: true })
  fareSnapshot: FareSnapshot;
}

export const SegmentSchema = SchemaFactory.createForClass(Segment);

@Schema({ _id: false })
export class ExtraBag {
  @Prop({ type: String, enum: Object.values(TripDirection), required: true })
  direction: TripDirection;

  // SERVICE-RULE: count must be <= the snapshotted extraBag.maxExtraBagsPerPassenger.
  @Prop({ type: Number, required: true, validate: integerValidator })
  count: number;
}

export const ExtraBagSchema = SchemaFactory.createForClass(ExtraBag);

@Schema()
export class Passenger {
  _id: Types.ObjectId;

  @Prop({ type: String, required: true })
  firstName: string;

  @Prop({ type: String, required: true })
  lastName: string;

  @Prop({ type: String, enum: Object.values(PassengerType), required: true })
  passengerType: PassengerType;

  @Prop({ type: String, required: true, validate: calendarDateValidator })
  dateOfBirth: string;

  @Prop({ type: String }) // TODO(VERIFY-21)
  documentNumber?: string;

  @Prop({ type: String, ref: 'Country' }) // TODO(VERIFY-21)
  nationality?: string;

  @Prop({ type: [ExtraBagSchema], required: true, default: [] })
  extraBags: ExtraBag[];

  @Prop({ type: String, default: null })
  ticketNumber: string | null;
}

export const PassengerSchema = SchemaFactory.createForClass(Passenger);

@Schema({ _id: false })
export class PriceLine {
  @Prop({ type: String, enum: Object.values(PriceLineKind), required: true })
  kind: PriceLineKind;

  @Prop({ type: String, enum: Object.values(TripDirection), required: true })
  direction: TripDirection;

  @Prop({ type: String, enum: Object.values(PassengerType) })
  passengerType?: PassengerType;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  unitMinor: number;

  @Prop({ type: Number, required: true, validate: integerValidator })
  quantity: number;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  totalMinor: number;
}

export const PriceLineSchema = SchemaFactory.createForClass(PriceLine);

// SERVICE-RULE: the server computes every price and recomputes totalMinor on every write.
@Schema({ _id: false })
export class PriceSnapshot {
  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;

  @Prop({ type: [PriceLineSchema], required: true })
  lines: PriceLine[];

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  totalMinor: number;
}

export const PriceSnapshotSchema = SchemaFactory.createForClass(PriceSnapshot);

PriceSnapshotSchema.pre('validate', function () {
  const linesTotal = this.lines.reduce((sum, line) => sum + line.totalMinor, 0);
  if (this.totalMinor !== linesTotal) {
    this.invalidate('totalMinor', 'totalMinor must equal the sum of the lines');
  }
});

@Schema({ _id: false })
export class AirlinePolicySnapshot {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Airline', required: true })
  airlineId: Types.ObjectId;

  @Prop({ type: String, required: true })
  airlineName: string;

  @Prop({ type: BaggagePolicySchema })
  baggagePolicy?: BaggagePolicy;

  @Prop({ type: CancellationPolicySchema })
  cancellationPolicy?: CancellationPolicy;
}

export const AirlinePolicySnapshotSchema = SchemaFactory.createForClass(
  AirlinePolicySnapshot,
);

// SERVICE-RULE: holdId must reference an ACTIVE hold owned by the user and not already linked; passengerCounts and tripType are copied from it.
// SERVICE-RULE: GEN-11 lifecycle (common/booking/booking-lifecycle.ts): PENDING_PAYMENT -> CONFIRMED -> COMPLETED, PENDING_PAYMENT -> EXPIRED, CONFIRMED -> CANCELLED. Every status change is a conditional update on the current status (bookingLifecyclePlugin rejects any other write); a disallowed request returns 409 INVALID_STATE_TRANSITION.
// SERVICE-RULE: confirmation and cancellation run in one transaction per SCHEMA.md §5.3 and §10.1.
// SERVICE-RULE: bookingReference and ticket numbers are assigned only at confirmation.
// SERVICE-RULE: bookings are never deleted.
@Schema({ timestamps: true, collection: 'flight_bookings', toJSON: baseToJSON })
export class FlightBooking {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'FlightHold',
    required: true,
  })
  holdId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(TripType), required: true })
  tripType: TripType;

  @Prop({ type: [SegmentSchema], required: true })
  segments: Segment[];

  @Prop({ type: [PassengerSchema], required: true })
  passengers: Passenger[];

  @Prop({ type: PassengerCountsSchema, required: true })
  passengerCounts: PassengerCounts;

  @Prop({ type: PriceSnapshotSchema, required: true })
  priceSnapshot: PriceSnapshot;

  @Prop({ type: [AirlinePolicySnapshotSchema], default: [] })
  policySnapshots: AirlinePolicySnapshot[];

  @Prop({ type: Date, default: null })
  policyAcceptedAt: Date | null;

  @Prop({
    type: String,
    enum: Object.values(BookingStatus),
    required: true,
    default: BookingStatus.PENDING_PAYMENT,
  })
  status: BookingStatus;

  @Prop({ type: String, default: null, match: /^[A-Z0-9]{6}$/ })
  bookingReference: string | null;

  @Prop({ type: Date, default: null })
  confirmedAt: Date | null;

  // GEN-11: set when the booking becomes COMPLETED (its last segment has arrived).
  @Prop({ type: Date, default: null })
  completedAt: Date | null;

  @Prop({ type: String, enum: Object.values(PaymentStatus), default: null })
  paymentStatus: PaymentStatus | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Payment', default: null })
  latestPaymentId: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  cancelledAt: Date | null;

  @Prop({
    type: String,
    enum: Object.values(FlightCancelledBy),
    default: null,
  })
  cancelledBy: FlightCancelledBy | null;

  @Prop({ type: String, default: null })
  cancellationReason: string | null;

  @Prop({ type: Number, default: null, min: 0, validate: integerValidator })
  refundDueMinor: number | null;
}

export type FlightBookingDocument = HydratedDocument<FlightBooking>;
export const FlightBookingSchema = SchemaFactory.createForClass(FlightBooking);
FlightBookingSchema.plugin(bookingLifecyclePlugin);

const calendarDateInZone = (instant: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);

const ageOn = (dateOfBirth: string, onDate: string) => {
  const years = Number(onDate.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  return onDate.slice(5) < dateOfBirth.slice(5) ? years - 1 : years;
};

const passengerTypeForAge = (age: number) => {
  if (age >= ADULT_MIN_AGE) {
    return PassengerType.ADULT;
  }
  return age >= CHILD_MIN_AGE ? PassengerType.CHILD : PassengerType.INFANT;
};

const firstDepartureDate = (segments: Segment[]) => {
  const snapshots = segments
    .map((segment) => segment.flightSnapshot)
    .filter(
      (snapshot) =>
        snapshot?.departureUtc && isTimeZone(snapshot.originTimeZone),
    )
    .sort((a, b) => a.departureUtc.getTime() - b.departureUtc.getTime());

  return snapshots.length > 0
    ? calendarDateInZone(snapshots[0].departureUtc, snapshots[0].originTimeZone)
    : null;
};

FlightBookingSchema.pre('validate', function () {
  const expectedSegments = this.tripType === TripType.ROUND_TRIP ? 2 : 1;
  if (this.segments.length !== expectedSegments) {
    this.invalidate(
      'segments',
      `${this.tripType} requires ${expectedSegments} segment(s)`,
    );
  }

  if (this.passengerCounts) {
    const countOf = (type: PassengerType) =>
      this.passengers.filter((p) => p.passengerType === type).length;
    if (
      countOf(PassengerType.ADULT) !== this.passengerCounts.adults ||
      countOf(PassengerType.CHILD) !== this.passengerCounts.children ||
      countOf(PassengerType.INFANT) !== this.passengerCounts.infants
    ) {
      this.invalidate('passengers', 'passengers must match passengerCounts');
    }
  }

  const departureDate = firstDepartureDate(this.segments);
  if (departureDate) {
    this.passengers.forEach((passenger, index) => {
      const age = ageOn(passenger.dateOfBirth ?? departureDate, departureDate);
      if (
        passenger.dateOfBirth &&
        passenger.passengerType !== passengerTypeForAge(age) // TODO(VERIFY-20)
      ) {
        this.invalidate(
          `passengers.${index}.passengerType`,
          'passengerType must agree with dateOfBirth at the first departure date',
        );
      }
    });
  }

  const airlineIds = this.policySnapshots.map((p) => String(p.airlineId));
  if (new Set(airlineIds).size !== airlineIds.length) {
    this.invalidate(
      'policySnapshots',
      'policySnapshots allows one entry per airline',
    );
  }
});

FlightBookingSchema.index(
  { bookingReference: 1 },
  {
    unique: true,
    partialFilterExpression: { bookingReference: { $type: 'string' } },
  },
);
FlightBookingSchema.index(
  { 'passengers.ticketNumber': 1 },
  {
    unique: true,
    partialFilterExpression: { 'passengers.ticketNumber': { $type: 'string' } },
  },
);
FlightBookingSchema.index({ userId: 1, createdAt: -1 });
FlightBookingSchema.index({ 'segments.flightId': 1, status: 1 });
FlightBookingSchema.index({ holdId: 1 }, { unique: true });
FlightBookingSchema.index({ status: 1, createdAt: -1 });
// GEN-11 completion sweep: Confirmed bookings whose segments have all arrived.
FlightBookingSchema.index({ status: 1, 'segments.flightSnapshot.arrivalUtc': 1 });

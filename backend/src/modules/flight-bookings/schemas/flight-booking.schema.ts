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

// GEN-11: "Flight bookings and hotel reservations shall follow the lifecycle Pending Payment ->
// Confirmed -> Completed, with Pending Payment -> Expired ... and Confirmed -> Cancelled", so a
// flight booking can be COMPLETED too. Allowed transitions: ../booking-lifecycle.ts.
const FLIGHT_BOOKING_STATUSES = [
  BookingStatus.PENDING_PAYMENT,
  BookingStatus.CONFIRMED,
  BookingStatus.COMPLETED,
  BookingStatus.EXPIRED,
  BookingStatus.CANCELLED,
];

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
// FLT-19: "extra baggage (bags and weight) per passenger up to the airline's maximum". The
// service checks count <= the airline's maxExtraBagsPerPassenger (FLT-08) and weightKgPerBag <=
// the cabin's maxWeightKgPerBag (FLT-04, FLT-08) at booking time.
@Schema({ _id: false })
export class ExtraBag {
  @Prop({ type: String, enum: Object.values(TripDirection), required: true })
  direction: TripDirection;

  @Prop({ type: Number, required: true, min: 1, validate: integerValidator })
  count: number;

  @Prop({ type: Number, required: true, min: 0.1 })
  weightKgPerBag: number;
}

export const ExtraBagSchema = SchemaFactory.createForClass(ExtraBag);

// FLT-19: "each passenger's full name, date of birth and passport/ID number".
@Schema()
export class Passenger {
  _id: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  fullName: string;

  @Prop({ type: String, enum: Object.values(PassengerType), required: true })
  passengerType: PassengerType;

  @Prop({ type: String, required: true, validate: calendarDateValidator })
  dateOfBirth: string;

  @Prop({ type: String, required: true })
  documentNumber: string;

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

// FLT-22: "When a user proceeds to payment, the system shall atomically reserve the requested
// seats only if enough remain, creating a booking in Pending Payment status held for 10 minutes.
// If payment does not succeed within the hold, the booking becomes Expired and the seats are
// released." The booking is created together with its seat reservation, in one transaction.
// SERVICE-RULE: every status change is a conditional update on the current status, allowed only
// if booking-lifecycle.ts (GEN-11) lists it.
// SERVICE-RULE: bookingReference and ticket numbers are assigned only at confirmation (FLT-23).
// SERVICE-RULE: bookings are never deleted.
@Schema({ timestamps: true, collection: 'flight_bookings', toJSON: baseToJSON })
export class FlightBooking {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  // FLT-22: the end of the 10-minute hold (never after the first departure). Set while the booking
  // is PENDING_PAYMENT; once it has passed, the booking can only become EXPIRED.
  @Prop({ type: Date, default: null })
  holdExpiresAt: Date | null;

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
    enum: FLIGHT_BOOKING_STATUSES,
    required: true,
    default: BookingStatus.PENDING_PAYMENT,
  })
  status: BookingStatus;

  @Prop({ type: String, default: null, match: /^[A-Z0-9]{6}$/ })
  bookingReference: string | null;

  @Prop({ type: Date, default: null })
  confirmedAt: Date | null;

  // GEN-11: set when the booking becomes Completed (its last flight has landed).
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
  if (this.status === BookingStatus.PENDING_PAYMENT && !this.holdExpiresAt) {
    this.invalidate(
      'holdExpiresAt',
      'holdExpiresAt is required while the booking is PENDING_PAYMENT',
    );
  }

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
// FLT-22: the expiry sweep finds PENDING_PAYMENT bookings whose hold has passed.
FlightBookingSchema.index({ status: 1, holdExpiresAt: 1 });
FlightBookingSchema.index({ status: 1, createdAt: -1 });
// BON-01: the analytics period (a booking dated by confirmedAt, else createdAt).
FlightBookingSchema.index({ confirmedAt: 1 });
FlightBookingSchema.index({ createdAt: 1 });
// GEN-11: the completion sweep finds CONFIRMED bookings whose flights have landed.
FlightBookingSchema.index({
  status: 1,
  'segments.flightSnapshot.arrivalUtc': 1,
});

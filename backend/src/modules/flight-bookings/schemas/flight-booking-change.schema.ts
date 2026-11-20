import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { PaymentStatus } from '../../../common/enums/shared.enums';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  CURRENCY_REGEX,
  integerValidator,
} from '../../../common/schemas/schema.validators';
import { FlightChangeStatus, TripDirection } from '../flight-bookings.enums';
import {
  AirlinePolicySnapshot,
  AirlinePolicySnapshotSchema,
  PriceSnapshot,
  PriceSnapshotSchema,
  Segment,
  SegmentSchema,
} from './flight-booking.schema';

// The flight a change replaces: the booking segment as it was when the change was requested.
@Schema({ _id: false })
export class ReplacedFlight {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Flight', required: true })
  flightId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  cabinId: Types.ObjectId;
}

export const ReplacedFlightSchema =
  SchemaFactory.createForClass(ReplacedFlight);

// FLT-27: "change a Confirmed flight booking's date or flight (same route and cabin), paying any
// fare difference via Stripe or receiving a refund of a lower fare, subject to seat
// availability". One change of one flight (direction) of a booking. A change that costs more
// holds the new seats (heldCount, FLT-22) for its own 10-minute hold and is paid as a payment
// "booking" of type FLIGHT_CHANGE whose id is this change's; the webhook applies it. A change
// that costs the same or less is applied at once and stored APPLIED.
// SERVICE-RULE: every status change is a conditional update on the current status
// (PENDING_PAYMENT -> APPLIED | EXPIRED only).
// SERVICE-RULE: applying it writes the booking in the same transaction, conditional on the booking
// still being CONFIRMED on the `from` flight; the replaced flight's seat assignments are deleted
// there too (FLT-28, SCHEMA.md §5.8).
// SERVICE-RULE: an EXPIRED change released its held seats in the transaction that expired it.
// SERVICE-RULE: changes are never deleted.
@Schema({
  timestamps: true,
  collection: 'flight_booking_changes',
  toJSON: baseToJSON,
})
export class FlightBookingChange {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'FlightBooking',
    required: true,
  })
  bookingId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(TripDirection), required: true })
  direction: TripDirection;

  @Prop({ type: ReplacedFlightSchema, required: true })
  from: ReplacedFlight;

  // The booking's new segment for `direction`, snapshotted from the new flight (FLT-22 snapshots).
  @Prop({ type: SegmentSchema, required: true })
  to: Segment;

  // How many seats the booking occupies (adults + children): held, then confirmed, on `to`.
  @Prop({ type: Number, required: true, min: 1, validate: integerValidator })
  seats: number;

  // The booking's whole price and policies once the change is applied.
  @Prop({ type: PriceSnapshotSchema, required: true })
  newPrice: PriceSnapshot;

  @Prop({ type: [AirlinePolicySnapshotSchema], default: [] })
  newPolicySnapshots: AirlinePolicySnapshot[];

  // The changed flight's share of the price before and after; difference = new - old (> 0: paid
  // via Stripe; < 0: refunded).
  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  oldLegMinor: number;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  newLegMinor: number;

  @Prop({ type: Number, required: true, validate: integerValidator })
  differenceMinor: number;

  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;

  @Prop({
    type: String,
    enum: Object.values(FlightChangeStatus),
    required: true,
  })
  status: FlightChangeStatus;

  // FLT-22: the end of the new seats' hold while PENDING_PAYMENT (never after either flight's
  // departure); null for a change applied at once.
  @Prop({ type: Date, default: null })
  holdExpiresAt: Date | null;

  // PAY-02: when the traveler accepted the new airline's policies (the airline changed); null when
  // the airline stayed the same.
  @Prop({ type: Date, default: null })
  policyAcceptedAt: Date | null;

  // PAY-01: the latest payment attempt for the difference, and its status (as on a booking).
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Payment', default: null })
  latestPaymentId: Types.ObjectId | null;

  @Prop({ type: String, enum: Object.values(PaymentStatus), default: null })
  paymentStatus: PaymentStatus | null;

  @Prop({ type: Date, default: null })
  appliedAt: Date | null;

  @Prop({ type: Date, default: null })
  expiredAt: Date | null;
}

export type FlightBookingChangeDocument = HydratedDocument<FlightBookingChange>;
export const FlightBookingChangeSchema =
  SchemaFactory.createForClass(FlightBookingChange);

FlightBookingChangeSchema.pre('validate', function () {
  if (
    this.status === FlightChangeStatus.PENDING_PAYMENT &&
    (!this.holdExpiresAt || this.differenceMinor <= 0)
  ) {
    this.invalidate(
      'holdExpiresAt',
      'A change waiting for payment needs a hold and a positive difference',
    );
  }
  if (this.differenceMinor !== this.newLegMinor - this.oldLegMinor) {
    this.invalidate(
      'differenceMinor',
      'differenceMinor must equal newLegMinor - oldLegMinor',
    );
  }
});

// At most one change waiting for payment per booking (a new request expires the previous one
// first, in its transaction).
FlightBookingChangeSchema.index(
  { bookingId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: FlightChangeStatus.PENDING_PAYMENT },
  },
);
// The booking's changes (its details, its paid changes for a refund).
FlightBookingChangeSchema.index({ bookingId: 1, status: 1, createdAt: -1 });
// The hold sweep.
FlightBookingChangeSchema.index({ status: 1, holdExpiresAt: 1 });
// FLT-06: pending changes onto a flight the airline cancels.
FlightBookingChangeSchema.index({ 'to.flightId': 1, status: 1 });

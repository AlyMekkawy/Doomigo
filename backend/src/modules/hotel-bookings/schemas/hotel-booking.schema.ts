import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import {
  BookingStatus,
  PaymentStatus,
} from '../../../common/enums/shared.enums';
import {
  CancellationPolicy,
  CancellationPolicySchema,
} from '../../../common/schemas/cancellation-policy.schema';
import { bookingLifecyclePlugin } from '../../../common/booking/booking-lifecycle';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  CURRENCY_REGEX,
  LOCAL_TIME_REGEX,
  calendarDateValidator,
  integerValidator,
  minArraySize,
  timeZoneValidator,
} from '../../../common/schemas/schema.validators';
import { HotelCancelledBy } from '../hotel-bookings.enums';

@Schema({ _id: false })
export class BookedNight {
  @Prop({ type: String, required: true, validate: calendarDateValidator })
  localDate: string;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  priceMinor: number;
}

export const BookedNightSchema = SchemaFactory.createForClass(BookedNight);

@Schema({ _id: false })
export class BookedRoom {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Room', required: true })
  roomId: Types.ObjectId;

  @Prop({ type: String, required: true })
  roomNumber: string;

  @Prop({ type: String, required: true })
  roomType: string;

  @Prop({ type: Number, required: true, min: 1, validate: integerValidator })
  maxOccupancy: number;

  @Prop({ type: [BookedNightSchema], required: true })
  nights: BookedNight[];

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  subtotalMinor: number;
}

export const BookedRoomSchema = SchemaFactory.createForClass(BookedRoom);

@Schema({ _id: false })
export class HotelPriceSnapshot {
  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  totalMinor: number;
}

export const HotelPriceSnapshotSchema =
  SchemaFactory.createForClass(HotelPriceSnapshot);

@Schema({ _id: false })
export class HotelPolicySnapshot {
  @Prop({ type: CancellationPolicySchema, required: true })
  cancellationPolicy: CancellationPolicy;

  @Prop({ type: String })
  houseRules?: string;

  @Prop({ type: String, required: true, match: LOCAL_TIME_REGEX })
  checkInTime: string;

  @Prop({ type: String, required: true, match: LOCAL_TIME_REGEX })
  checkOutTime: string;

  @Prop({ type: String, required: true, validate: timeZoneValidator })
  timeZone: string;
}

export const HotelPolicySnapshotSchema =
  SchemaFactory.createForClass(HotelPolicySnapshot);

// SERVICE-RULE: every room must belong to hotelId, and checkInDate must be >= today in hotel.timeZone.
// SERVICE-RULE: create, expire, confirm and cancel run in transactions per SCHEMA.md §7.1 and §10.1; a partial room hold returns 409 ROOMS_UNAVAILABLE.
// SERVICE-RULE: GEN-11 lifecycle (common/booking/booking-lifecycle.ts): PENDING_PAYMENT -> CONFIRMED -> COMPLETED, PENDING_PAYMENT -> EXPIRED, CONFIRMED -> CANCELLED. Every status change is a conditional update on the current status (bookingLifecyclePlugin rejects any other write); a disallowed request returns 409 INVALID_STATE_TRANSITION.
// SERVICE-RULE: bookings are never deleted.
@Schema({ timestamps: true, collection: 'hotel_bookings', toJSON: baseToJSON })
export class HotelBooking {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Hotel', required: true })
  hotelId: Types.ObjectId;

  @Prop({
    type: [BookedRoomSchema],
    required: true,
    validate: minArraySize(1),
  })
  rooms: BookedRoom[];

  @Prop({ type: String, required: true, validate: calendarDateValidator })
  checkInDate: string;

  @Prop({ type: String, required: true, validate: calendarDateValidator })
  checkOutDate: string;

  @Prop({ type: Number, required: true, validate: integerValidator })
  nightCount: number;

  @Prop({ type: Number, required: true, min: 1, validate: integerValidator })
  guestCount: number;

  @Prop({
    type: String,
    enum: Object.values(BookingStatus),
    required: true,
    default: BookingStatus.PENDING_PAYMENT,
  })
  status: BookingStatus;

  @Prop({ type: Date, required: true })
  holdExpiresAt: Date;

  @Prop({ type: HotelPriceSnapshotSchema, required: true })
  priceSnapshot: HotelPriceSnapshot;

  @Prop({ type: HotelPolicySnapshotSchema, default: null })
  policySnapshot: HotelPolicySnapshot | null;

  @Prop({ type: Date, default: null })
  policyAcceptedAt: Date | null;

  @Prop({ type: String, default: null })
  bookingReference: string | null;

  @Prop({ type: Date, default: null })
  confirmedAt: Date | null;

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
    enum: Object.values(HotelCancelledBy),
    default: null,
  })
  cancelledBy: HotelCancelledBy | null;

  @Prop({ type: String, default: null })
  cancellationReason: string | null;

  @Prop({ type: Number, default: null, min: 0, validate: integerValidator })
  refundDueMinor: number | null;
}

export type HotelBookingDocument = HydratedDocument<HotelBooking>;
export const HotelBookingSchema = SchemaFactory.createForClass(HotelBooking);
HotelBookingSchema.plugin(bookingLifecyclePlugin);

HotelBookingSchema.pre('validate', function () {
  if (
    this.checkInDate &&
    this.checkOutDate &&
    this.checkOutDate <= this.checkInDate
  ) {
    this.invalidate('checkOutDate', 'checkOutDate must be after checkInDate');
  }

  const roomIds = this.rooms.map((room) => String(room.roomId));
  if (new Set(roomIds).size !== roomIds.length) {
    this.invalidate('rooms', 'rooms must not contain duplicates');
  }

  const totalOccupancy = this.rooms.reduce(
    (sum, room) => sum + room.maxOccupancy,
    0,
  );
  if (this.guestCount > totalOccupancy) {
    this.invalidate(
      'guestCount',
      'guestCount must not exceed the sum of the rooms maxOccupancy',
    );
  }

  const roomsTotal = this.rooms.reduce(
    (sum, room) => sum + room.subtotalMinor,
    0,
  );
  if (this.priceSnapshot && this.priceSnapshot.totalMinor !== roomsTotal) {
    this.invalidate(
      'priceSnapshot.totalMinor',
      'totalMinor must equal the sum of the room subtotals',
    );
  }
});

HotelBookingSchema.index(
  { bookingReference: 1 },
  {
    unique: true,
    partialFilterExpression: { bookingReference: { $type: 'string' } },
  },
);
HotelBookingSchema.index({ userId: 1, createdAt: -1 });
HotelBookingSchema.index({ hotelId: 1, checkInDate: 1 });
HotelBookingSchema.index({ status: 1, holdExpiresAt: 1 });
HotelBookingSchema.index({ status: 1, checkOutDate: 1 });

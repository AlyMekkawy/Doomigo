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
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  CURRENCY_REGEX,
  LOCAL_TIME_REGEX,
  calendarDateValidator,
  integerValidator,
  minArraySize,
  timeZoneValidator,
} from '../../../common/schemas/schema.validators';
import { MAX_CHILD_AGE } from '../../../config/business.constants';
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

  // HTL-16: the guests assigned to this room: adults, and each child's age (0-17).
  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  adults: number;

  @Prop({
    type: [
      { type: Number, min: 0, max: MAX_CHILD_AGE, validate: integerValidator },
    ],
    default: [],
  })
  childAges: number[];

  // HTL-16: "that room's price at booking time", charged for each night.
  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  pricePerNightMinor: number;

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

// PAY-02: the hotel's policies as they were when the rooms were held (HTL-18); shown before
// payment and accepted as they are. A hotel without a cancellation policy is non-refundable (null).
@Schema({ _id: false })
export class HotelPolicySnapshot {
  @Prop({ type: CancellationPolicySchema, default: null })
  cancellationPolicy: CancellationPolicy | null;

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
// SERVICE-RULE: every status change is a conditional update on the current status; other transitions return 409 INVALID_STATE_TRANSITION.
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

  // HTL-16: "No room's guests may exceed its maximum occupancy", "at least one adult per
  // reservation"; every booked room has at least one guest.
  let guests = 0;
  let adults = 0;
  this.rooms.forEach((room, index) => {
    const roomGuests = room.adults + (room.childAges?.length ?? 0);
    guests += roomGuests;
    adults += room.adults;
    if (roomGuests < 1) {
      this.invalidate(`rooms.${index}`, 'each room needs at least one guest');
    }
    if (roomGuests > room.maxOccupancy) {
      this.invalidate(
        `rooms.${index}`,
        "a room's guests must not exceed its maxOccupancy",
      );
    }
    if (room.subtotalMinor !== room.nights.length * room.pricePerNightMinor) {
      this.invalidate(
        `rooms.${index}.subtotalMinor`,
        'subtotalMinor must equal nights x pricePerNightMinor',
      );
    }
  });
  if (this.rooms.length > 0 && adults < 1) {
    this.invalidate('rooms', 'a reservation needs at least one adult');
  }
  if (this.guestCount !== guests) {
    this.invalidate('guestCount', "guestCount must equal the rooms' guests");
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
// BON-01: the analytics period (a booking dated by confirmedAt, else createdAt).
HotelBookingSchema.index({ confirmedAt: 1 });
HotelBookingSchema.index({ createdAt: 1 });

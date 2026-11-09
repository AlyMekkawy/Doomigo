import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  CURRENCY_REGEX,
  calendarDateValidator,
  integerValidator,
} from '../../../common/schemas/schema.validators';
import { AvailabilityStatus } from '../hotels.enums';

// SERVICE-RULE: a night is bookable only if a row exists with status AVAILABLE.
// SERVICE-RULE: set bookingId when HELD or BOOKED, heldUntil when HELD, and blockedReason when BLOCKED; these rows change through updateMany, so the schema cannot enforce it.
// SERVICE-RULE: availability PATCH must never modify HELD or BOOKED rows; filter on status $in [AVAILABLE, BLOCKED].
// SERVICE-RULE: a hold (AVAILABLE -> HELD) re-reads the room inside its transaction and aborts unless it is ACTIVE and not deleted; deactivate, delete and block/remove write the room's AVAILABLE nights in a transaction so they conflict with such a hold (HTL-06, SCHEMA.md §7.1).
// SERVICE-RULE: limit bulk availability inserts to MAX_AVAILABILITY_RANGE_DAYS and reject the whole range if a date already has a row (HTL-04).
@Schema({
  timestamps: true,
  collection: 'room_availabilities',
  toJSON: baseToJSON,
})
export class RoomAvailability {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Room', required: true })
  roomId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Hotel', required: true })
  hotelId: Types.ObjectId;

  @Prop({ type: String, required: true, validate: calendarDateValidator })
  localDate: string;

  @Prop({
    type: String,
    enum: Object.values(AvailabilityStatus),
    required: true,
    default: AvailabilityStatus.AVAILABLE,
  })
  status: AvailabilityStatus;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  priceMinor: number;

  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'HotelBooking',
    default: null,
  })
  bookingId: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  heldUntil: Date | null;

  @Prop({ type: String, default: null })
  blockedReason: string | null;
}

export type RoomAvailabilityDocument = HydratedDocument<RoomAvailability>;
export const RoomAvailabilitySchema =
  SchemaFactory.createForClass(RoomAvailability);

RoomAvailabilitySchema.index({ roomId: 1, localDate: 1 }, { unique: true });
RoomAvailabilitySchema.index({ hotelId: 1, localDate: 1, status: 1 });
RoomAvailabilitySchema.index({ status: 1, heldUntil: 1 });
RoomAvailabilitySchema.index({ bookingId: 1 });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { Image, ImageSchema } from '../../../common/schemas/image.schema';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  CURRENCY_REGEX,
  integerValidator,
  maxArraySize,
} from '../../../common/schemas/schema.validators';
import { MAX_IMAGES_PER_ENTITY } from '../../../config/business.constants';
import { RoomStatus } from '../hotels.enums';

// SERVICE-RULE: currency must equal BOOKING_CURRENCY; the service rejects any other inventory price.
// SERVICE-RULE: delete is a soft delete allowed only for a room that has never been reserved, otherwise 409 ROOM_HAS_BEEN_RESERVED (HTL-06, SCHEMA.md §6.2).
// SERVICE-RULE: deactivation (status INACTIVE) returns 409 ROOM_HAS_FUTURE_BOOKINGS if nights from today onward are HELD or BOOKED (HTL-06).
@Schema({ timestamps: true, collection: 'rooms', toJSON: baseToJSON })
export class Room {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Hotel', required: true })
  hotelId: Types.ObjectId;

  @Prop({ type: String, required: true })
  roomNumber: string;

  @Prop({ type: String, required: true })
  roomType: string;

  @Prop({ type: Number, required: true, min: 1, validate: integerValidator })
  maxOccupancy: number;

  @Prop({ type: Number, min: 1, validate: integerValidator })
  bedCount?: number;

  @Prop({ type: String })
  bedConfiguration?: string;

  @Prop({ type: [String], default: [] })
  amenities: string[];

  @Prop({
    type: [ImageSchema],
    default: [],
    validate: maxArraySize(MAX_IMAGES_PER_ENTITY),
  })
  images: Image[];

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  basePriceMinor: number;

  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;

  @Prop({
    type: String,
    enum: Object.values(RoomStatus),
    required: true,
    default: RoomStatus.ACTIVE,
  })
  status: RoomStatus;

  @Prop({ type: Date, default: null })
  deletedAt: Date | null;
}

export type RoomDocument = HydratedDocument<Room>;
export const RoomSchema = SchemaFactory.createForClass(Room);

RoomSchema.index({ hotelId: 1, roomNumber: 1 }, { unique: true });
RoomSchema.index({ hotelId: 1, status: 1 });

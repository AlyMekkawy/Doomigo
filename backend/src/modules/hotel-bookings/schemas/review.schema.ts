import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import {
  Moderation,
  ModerationSchema,
} from '../../../common/schemas/moderation.schema';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import { integerValidator } from '../../../common/schemas/schema.validators';
import { MAX_REVIEW_TEXT_LENGTH } from '../../../config/business.constants';

// SERVICE-RULE: authorUserId must own the booking and its status must be COMPLETED (HTL-23).
// SERVICE-RULE: create, edit and delete recompute hotel.avgRating and hotel.reviewCount; hidden reviews are excluded.
@Schema({ timestamps: true, collection: 'reviews', toJSON: baseToJSON })
export class Review {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'HotelBooking',
    required: true,
  })
  hotelBookingId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Hotel', required: true })
  hotelId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  authorUserId: Types.ObjectId;

  @Prop({
    type: Number,
    required: true,
    min: 1,
    max: 5,
    validate: integerValidator,
  })
  rating: number;

  // HTL-23: "an optional review (max 1000 characters)": null when only a rating was given.
  @Prop({ type: String, default: null, maxlength: MAX_REVIEW_TEXT_LENGTH })
  text: string | null;

  @Prop({ type: ModerationSchema, required: true, default: () => ({}) })
  moderation: Moderation;

  @Prop({ type: Date, default: null })
  editedAt: Date | null;
}

export type ReviewDocument = HydratedDocument<Review>;
export const ReviewSchema = SchemaFactory.createForClass(Review);

ReviewSchema.index({ hotelBookingId: 1 }, { unique: true });
ReviewSchema.index({ hotelId: 1, 'moderation.isHidden': 1, createdAt: -1 });
ReviewSchema.index({ authorUserId: 1 });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import {
  Moderation,
  ModerationSchema,
} from '../../../common/schemas/moderation.schema';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import { integerValidator } from '../../../common/schemas/schema.validators';
import {
  MAX_REVIEW_RATING,
  MAX_REVIEW_TEXT_LENGTH,
  MIN_REVIEW_RATING,
} from '../../../config/business.constants';

// SERVICE-RULE: authorUserId must own the booking and its status must be COMPLETED (HTL-23).
// SERVICE-RULE: one review per reservation, however many rooms it has (the unique index below).
// SERVICE-RULE: create, edit and delete recompute hotel.avgRating and hotel.reviewCount in the same
// transaction; hidden reviews are excluded.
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
    min: MIN_REVIEW_RATING,
    max: MAX_REVIEW_RATING,
    validate: integerValidator,
  })
  rating: number;

  // HTL-23: the written review is optional; null when the user only gave a rating.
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

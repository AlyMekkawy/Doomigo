import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

import {
  CancellationPolicy,
  CancellationPolicySchema,
} from '../../../common/schemas/cancellation-policy.schema';
import { Image, ImageSchema } from '../../../common/schemas/image.schema';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  LOCAL_TIME_REGEX,
  integerValidator,
  maxArraySize,
  timeZoneValidator,
} from '../../../common/schemas/schema.validators';
import { MAX_IMAGES_PER_ENTITY } from '../../../config/business.constants';

// SERVICE-RULE: a hotel with no cancellationPolicy is not bookable.
// SERVICE-RULE: keep avgRating and reviewCount in sync on review create, edit, delete and hide; hidden reviews are excluded.
// SERVICE-RULE: hotels are never hard-deleted while rooms or bookings exist; use isActive: false.
@Schema({ timestamps: true, collection: 'hotels', toJSON: baseToJSON })
export class Hotel {
  @Prop({ type: String, required: true })
  name: string;

  @Prop({ type: String, ref: 'City', required: true })
  cityId: string;

  @Prop({ type: String, required: true })
  address: string;

  @Prop({ type: String })
  description?: string;

  @Prop({ type: Number, min: 1, max: 5, validate: integerValidator })
  starRating?: number;

  @Prop({
    type: [{ type: String, trim: true, lowercase: true }], // TODO(VERIFY-22)
    default: [],
  })
  amenities: string[];

  @Prop({
    type: [ImageSchema],
    default: [],
    validate: maxArraySize(MAX_IMAGES_PER_ENTITY),
  })
  images: Image[];

  @Prop({ type: String, required: true, validate: timeZoneValidator })
  timeZone: string;

  @Prop({ type: String, required: true, match: LOCAL_TIME_REGEX })
  checkInTime: string;

  @Prop({ type: String, required: true, match: LOCAL_TIME_REGEX })
  checkOutTime: string;

  @Prop({ type: CancellationPolicySchema, default: null })
  cancellationPolicy: CancellationPolicy | null;

  @Prop({ type: String })
  houseRules?: string;

  @Prop({ type: Number, required: true, default: 0 })
  avgRating: number;

  @Prop({
    type: Number,
    required: true,
    default: 0,
    min: 0,
    validate: integerValidator,
  })
  reviewCount: number;

  @Prop({ type: Boolean, required: true, default: true })
  isActive: boolean;
}

export type HotelDocument = HydratedDocument<Hotel>;
export const HotelSchema = SchemaFactory.createForClass(Hotel);

HotelSchema.index({ cityId: 1, isActive: 1 });
HotelSchema.index({ name: 'text', description: 'text' });
HotelSchema.index({ cityId: 1, avgRating: -1 });

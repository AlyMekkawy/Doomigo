import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

import {
  BaggagePolicy,
  BaggagePolicySchema,
} from '../../../common/schemas/baggage-policy.schema';
import {
  CancellationPolicy,
  CancellationPolicySchema,
} from '../../../common/schemas/cancellation-policy.schema';
import { Image, ImageSchema } from '../../../common/schemas/image.schema';
import { baseToJSON } from '../../../common/schemas/schema.transforms';

// SERVICE-RULE: an airline without policies stays bookable (no requirement blocks it): no baggagePolicy allows no extra bags (FLT-19), no cancellationPolicy is non-refundable (FLT-09: "if no tier applies, the refund is 0%"), and PAY-02 shows exactly that before payment.
// SERVICE-RULE: airlines are never hard-deleted while flights or bookings exist; use isActive: false.
@Schema({ timestamps: true, collection: 'airlines', toJSON: baseToJSON })
export class Airline {
  @Prop({
    type: String,
    required: true,
    trim: true,
    minlength: 1,
    maxlength: 100,
  })
  name: string;

  @Prop({
    type: String,
    required: true,
    trim: true,
    uppercase: true,
    match: /^[A-Z0-9]{2}$/,
  })
  code: string;

  @Prop({ type: String, trim: true, maxlength: 1000 })
  description?: string;

  @Prop({ type: ImageSchema, default: null })
  logo: Image | null;

  @Prop({ type: BaggagePolicySchema, default: null })
  baggagePolicy: BaggagePolicy | null;

  @Prop({ type: CancellationPolicySchema, default: null })
  cancellationPolicy: CancellationPolicy | null;

  @Prop({ type: Boolean, required: true, default: true })
  isActive: boolean;
}

export type AirlineDocument = HydratedDocument<Airline>;
export const AirlineSchema = SchemaFactory.createForClass(Airline);

AirlineSchema.index({ code: 1 }, { unique: true });
AirlineSchema.index({ name: 1 });

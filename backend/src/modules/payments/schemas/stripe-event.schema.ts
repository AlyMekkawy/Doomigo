import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

import { baseToJSON } from '../../../common/schemas/schema.transforms';
import { StripeEventStatus } from '../payments.enums';

// SERVICE-RULE: verify the signature against the raw body and re-retrieve the PaymentIntent from Stripe; a duplicate eventId returns 200 and stops (SCHEMA.md §7.4).
// SERVICE-RULE: stripe events are never deleted.
@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'stripe_events',
  toJSON: baseToJSON,
})
export class StripeEvent {
  @Prop({ type: String, required: true })
  eventId: string;

  @Prop({ type: String, required: true })
  type: string;

  @Prop({
    type: String,
    enum: Object.values(StripeEventStatus),
    required: true,
  })
  status: StripeEventStatus;

  @Prop({ type: String, default: null })
  error: string | null;

  @Prop({ type: Date, default: null })
  processedAt: Date | null;

  // Set by timestamps. A required @Prop here would fail validation before timestamps run.
  createdAt: Date;
}

export type StripeEventDocument = HydratedDocument<StripeEvent>;
export const StripeEventSchema = SchemaFactory.createForClass(StripeEvent);

StripeEventSchema.index({ eventId: 1 }, { unique: true });

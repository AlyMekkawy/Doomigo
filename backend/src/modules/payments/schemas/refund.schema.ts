import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  CURRENCY_REGEX,
  integerValidator,
} from '../../../common/schemas/schema.validators';
import { BookingType, RefundReason, RefundStatus } from '../payments.enums';

const REASONS_WITHOUT_POLICY = [
  RefundReason.PROVIDER_CANCELLATION,
  RefundReason.LATE_PAYMENT_NO_INVENTORY,
];

@Schema({ _id: false })
export class AppliedPolicy {
  @Prop({ type: Number, required: true })
  policyVersion: number;

  @Prop({ type: Number, required: true })
  hoursBefore: number;

  @Prop({ type: Number, required: true })
  matchedTierMinHours: number;

  @Prop({ type: Number, required: true, min: 0, max: 100 })
  refundPercent: number;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  flatFeeMinor: number;
}

export const AppliedPolicySchema = SchemaFactory.createForClass(AppliedPolicy);

// SERVICE-RULE: paymentId must be a SUCCEEDED payment, and non-failed refunds for it must total <= payment.amountMinor.
// SERVICE-RULE: if the computed refund is 0, create no Refund and record refundDueMinor: 0 on the booking.
// SERVICE-RULE: refunds are never deleted.
@Schema({ timestamps: true, collection: 'refunds', toJSON: baseToJSON })
export class Refund {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Payment', required: true })
  paymentId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(BookingType), required: true })
  bookingType: BookingType;

  // Points at flight_bookings or hotel_bookings by bookingType, so it has no single ref.
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  bookingId: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1, validate: integerValidator })
  amountMinor: number;

  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;

  @Prop({
    type: String,
    enum: Object.values(RefundStatus),
    required: true,
    default: RefundStatus.PENDING,
  })
  status: RefundStatus;

  @Prop({ type: String, default: null })
  stripeRefundId: string | null;

  @Prop({ type: String, enum: Object.values(RefundReason), required: true })
  reason: RefundReason;

  @Prop({ type: AppliedPolicySchema, default: null })
  appliedPolicy: AppliedPolicy | null;

  @Prop({ type: String, default: null })
  failureReason: string | null;
}

export type RefundDocument = HydratedDocument<Refund>;
export const RefundSchema = SchemaFactory.createForClass(Refund);

RefundSchema.pre('validate', function () {
  if (
    this.appliedPolicy == null &&
    this.reason &&
    !REASONS_WITHOUT_POLICY.includes(this.reason)
  ) {
    this.invalidate(
      'appliedPolicy',
      'appliedPolicy may be null only for provider or late-payment refunds',
    );
  }
});

RefundSchema.index(
  { stripeRefundId: 1 },
  {
    unique: true,
    partialFilterExpression: { stripeRefundId: { $type: 'string' } },
  },
);
RefundSchema.index({ paymentId: 1 });
RefundSchema.index({ userId: 1, createdAt: -1 });

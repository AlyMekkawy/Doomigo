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
  RefundReason.DUPLICATE_PAYMENT,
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

// SERVICE-RULE: paymentId must be a payment Stripe verified as succeeded, and amountMinor must be <= payment.amountMinor.
// SERVICE-RULE: one refund per payment (unique paymentId): a booking is cancelled at most once, as a whole (GEN-11, HTL-21).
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

  // When the sweep last asked Stripe about this Pending refund (reconcilePending), so it moves on
  // to the next ones while Stripe keeps some pending.
  @Prop({ type: Date, default: null })
  checkedAt: Date | null;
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
      'appliedPolicy may be null only for provider, late-payment or duplicate-payment refunds',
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
// PAY-03: one refund per payment. A repeated webhook or a retried cancellation finds the existing
// refund instead of refunding twice.
RefundSchema.index({ paymentId: 1 }, { unique: true });
RefundSchema.index({ userId: 1, createdAt: -1 });
// The booking details (RefundsService.getForBooking).
RefundSchema.index({ bookingType: 1, bookingId: 1, createdAt: -1 });
// The sweep: unsent refunds, and sent ones still Pending, least recently checked first
// (RefundsService.reconcilePending).
RefundSchema.index({ status: 1, checkedAt: 1 });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { PaymentStatus } from '../../../common/enums/shared.enums';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  CURRENCY_REGEX,
  integerValidator,
  maxArraySize,
} from '../../../common/schemas/schema.validators';
import { STATUS_HISTORY_MAX } from '../../../config/business.constants';
import { BookingType, PaymentEventSource } from '../payments.enums';

@Schema({ _id: false })
export class StatusHistoryEntry {
  @Prop({ type: String, enum: Object.values(PaymentStatus), required: true })
  status: PaymentStatus;

  @Prop({ type: Date, required: true })
  at: Date;

  @Prop({
    type: String,
    enum: Object.values(PaymentEventSource),
    required: true,
  })
  source: PaymentEventSource;
}

export const StatusHistoryEntrySchema =
  SchemaFactory.createForClass(StatusHistoryEntry);

// SERVICE-RULE: amountMinor always comes from the booking's priceSnapshot.totalMinor, never from the client.
// SERVICE-RULE: never store card data or the Stripe client_secret.
// SERVICE-RULE: check the POST /api/payments preconditions in SCHEMA.md §7.3 before creating a payment; retry creates a new Payment with the next attemptNumber.
// SERVICE-RULE: cap statusHistory with $push + $slice, because updates skip the schema's array size check.
// SERVICE-RULE: payments never set booking status; the booking module decides.
// SERVICE-RULE: payments are never deleted.
@Schema({ timestamps: true, collection: 'payments', toJSON: baseToJSON })
export class Payment {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(BookingType), required: true })
  bookingType: BookingType;

  // Points at flight_bookings or hotel_bookings by bookingType, so it has no single ref.
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  bookingId: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1, validate: integerValidator })
  attemptNumber: number;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  amountMinor: number;

  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;

  @Prop({
    type: String,
    enum: Object.values(PaymentStatus),
    required: true,
    default: PaymentStatus.PENDING,
  })
  status: PaymentStatus;

  @Prop({ type: String, default: null })
  stripePaymentIntentId: string | null;

  @Prop({ type: String, required: true })
  idempotencyKey: string;

  @Prop({ type: String, default: null })
  failureReason: string | null;

  @Prop({ type: Date, default: null })
  verifiedAt: Date | null;

  @Prop({
    type: [StatusHistoryEntrySchema],
    required: true,
    default: [],
    validate: maxArraySize(STATUS_HISTORY_MAX),
  })
  statusHistory: StatusHistoryEntry[];
}

export type PaymentDocument = HydratedDocument<Payment>;
export const PaymentSchema = SchemaFactory.createForClass(Payment);

PaymentSchema.index({ idempotencyKey: 1 }, { unique: true });
PaymentSchema.index(
  { stripePaymentIntentId: 1 },
  {
    unique: true,
    partialFilterExpression: { stripePaymentIntentId: { $type: 'string' } },
  },
);
PaymentSchema.index(
  { bookingType: 1, bookingId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: 'SUCCEEDED' } },
);
PaymentSchema.index({ bookingType: 1, bookingId: 1, createdAt: -1 });
// PAY-01: two parallel starts or retries for one booking cannot both create the same attempt;
// the loser gets 409 PAYMENT_IN_PROGRESS.
PaymentSchema.index(
  { bookingType: 1, bookingId: 1, attemptNumber: 1 },
  { unique: true },
);
PaymentSchema.index({ userId: 1, createdAt: -1 });

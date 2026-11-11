import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

import { integerValidator } from './schema.validators';

@Schema({ _id: false })
export class CancellationTier {
  @Prop({ type: Number, required: true })
  minHoursBefore: number;

  @Prop({ type: Number, required: true, min: 0, max: 100 })
  refundPercent: number;

  @Prop({
    type: Number,
    required: false,
    default: 0,
    min: 0,
    validate: integerValidator,
  })
  flatFeeMinor: number;
}

export const CancellationTierSchema =
  SchemaFactory.createForClass(CancellationTier);

const isSortedByHoursDescending = (tiers: CancellationTier[]) =>
  tiers.every(
    (tier, index) =>
      index === 0 || tiers[index - 1].minHoursBefore >= tier.minHoursBefore,
  );

// SERVICE-RULE: on every PUT, replace the subdocument, increment version, set updatedAt and write AuditLog POLICY_UPDATED.
// SERVICE-RULE: apply the refund rule from SCHEMA.md §0.4 using the policy snapshotted on the booking.
@Schema({ _id: false })
export class CancellationPolicy {
  // TODO(VERIFY-3)
  @Prop({
    type: Number,
    required: true,
    min: 1,
    validate: integerValidator,
  })
  version: number;

  @Prop({ type: Date, required: true })
  updatedAt: Date;

  @Prop({ type: Boolean, required: true })
  refundable: boolean;

  @Prop({
    type: [CancellationTierSchema],
    required: true,
    validate: {
      validator: isSortedByHoursDescending,
      message: 'tiers must be sorted descending by minHoursBefore',
    },
  })
  tiers: CancellationTier[];

  @Prop({ type: String })
  description?: string;
}

export const CancellationPolicySchema =
  SchemaFactory.createForClass(CancellationPolicy);

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

import { integerValidator } from './schema.validators';

// FLT-08: "a price per extra bag (>0) and a maximum number of extra bags per passenger (>=0).
// Each extra bag has the same maximum weight as the cabin's free baggage allowance."
// So there is no weight here: an extra bag's limit is the cabin's maxWeightKgPerBag (FLT-04).
// The free allowance itself is per cabin (FLT-04), not part of this policy.
@Schema({ _id: false })
export class ExtraBagPolicy {
  @Prop({ type: Number, required: true, min: 1, validate: integerValidator })
  priceMinor: number;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  maxExtraBagsPerPassenger: number;
}

export const ExtraBagPolicySchema =
  SchemaFactory.createForClass(ExtraBagPolicy);

// FLT-08: the airline's extra-bag policy. A PUT replaces it and increments version, so a
// booking's snapshot (FLT-19) records which version it was priced with.
@Schema({ _id: false })
export class BaggagePolicy {
  @Prop({ type: Number, required: true, min: 1, validate: integerValidator })
  version: number;

  @Prop({ type: Date, required: true })
  updatedAt: Date;

  @Prop({ type: ExtraBagPolicySchema, required: true })
  extraBag: ExtraBagPolicy;
}

export const BaggagePolicySchema = SchemaFactory.createForClass(BaggagePolicy);

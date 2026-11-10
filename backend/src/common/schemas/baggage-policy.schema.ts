import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

import { integerValidator } from './schema.validators';

import {
  MAX_AMOUNT_MINOR,
  MAX_FREE_BAGS,
} from '../../config/business.constants';

@Schema({ _id: false })
export class BaggagePolicy {
  // price per extra bag
  @Prop({
    type: Number,
    required: true,
    min: 1,
    max: MAX_AMOUNT_MINOR,
    validate: integerValidator,
  })
  priceMinor: number;

  // max extra bags per passenger
  @Prop({
    type: Number,
    required: true,
    min: 0,
    max: MAX_FREE_BAGS,
    validate: integerValidator,
  })
  maxExtraBagsPerPassenger: number;

  @Prop({ type: Number, required: true })
  version: number;

  @Prop({ type: Date, required: true })
  updatedAt: Date;

  @Prop({ type: String })
  description?: string;
}

export const BaggagePolicySchema = SchemaFactory.createForClass(BaggagePolicy);

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

import { CabinClass } from '../enums/shared.enums';
import { integerValidator } from './schema.validators';

@Schema({ _id: false })
export class BaggageAllowance {
  @Prop({ type: String, enum: Object.values(CabinClass), required: true })
  cabinClass: CabinClass;

  @Prop({ type: Number, required: true })
  carryOnPieces: number;

  @Prop({ type: Number, required: true })
  carryOnKgPerPiece: number;

  @Prop({ type: Number, required: true })
  checkedPieces: number;

  @Prop({ type: Number, required: true })
  checkedKgPerPiece: number;
}

export const BaggageAllowanceSchema =
  SchemaFactory.createForClass(BaggageAllowance);

@Schema({ _id: false })
export class ExtraBagPolicy {
  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  priceMinor: number;

  @Prop({ type: Number, required: true })
  kgPerBag: number;

  @Prop({ type: Number, required: true })
  maxExtraBagsPerPassenger: number;
}

export const ExtraBagPolicySchema =
  SchemaFactory.createForClass(ExtraBagPolicy);

// SERVICE-RULE: on every PUT, replace the subdocument, increment version, set updatedAt and write AuditLog POLICY_UPDATED.
@Schema({ _id: false })
export class BaggagePolicy {
  // TODO(VERIFY-4)
  @Prop({ type: Number, required: true })
  version: number;

  @Prop({ type: Date, required: true })
  updatedAt: Date;

  @Prop({ type: [BaggageAllowanceSchema], required: true })
  allowances: BaggageAllowance[];

  @Prop({ type: ExtraBagPolicySchema, required: true })
  extraBag: ExtraBagPolicy;

  @Prop({ type: String })
  description?: string;
}

export const BaggagePolicySchema = SchemaFactory.createForClass(BaggagePolicy);

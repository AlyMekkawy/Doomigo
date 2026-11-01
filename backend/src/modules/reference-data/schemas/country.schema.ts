import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

import { referenceToJSON } from '../../../common/schemas/schema.transforms';
import { CURRENCY_REGEX } from '../../../common/schemas/schema.validators';

// SERVICE-RULE: seeded and read-only through the API; the seed enforces the failure rules in SCHEMA.md §3.0.
@Schema({ timestamps: true, collection: 'countries', toJSON: referenceToJSON })
export class Country {
  @Prop({ type: String, required: true, match: /^[A-Z]{2}$/ })
  _id: string;

  @Prop({ type: String, required: true, trim: true })
  name: string;

  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;
}

export type CountryDocument = HydratedDocument<Country>;
export const CountrySchema = SchemaFactory.createForClass(Country);

CountrySchema.index({ name: 1 });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

import { referenceToJSON } from '../../../common/schemas/schema.transforms';
import {
  NO_WHITESPACE_REGEX,
  timeZoneValidator,
} from '../../../common/schemas/schema.validators';

// SERVICE-RULE: the seed checks countryCode exists and derives timeZone from the city's airports (SCHEMA.md §3.2).
@Schema({ timestamps: true, collection: 'cities', toJSON: referenceToJSON })
export class City {
  @Prop({ type: String, required: true, match: NO_WHITESPACE_REGEX })
  _id: string;

  @Prop({ type: String, required: true, trim: true })
  name: string;

  @Prop({ type: String, ref: 'Country', required: true })
  countryCode: string;

  @Prop({ type: String, default: null, validate: timeZoneValidator })
  timeZone: string | null;
}

export type CityDocument = HydratedDocument<City>;
export const CitySchema = SchemaFactory.createForClass(City);

CitySchema.index({ countryCode: 1, name: 1 });
CitySchema.index({ name: 'text' });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

import { referenceToJSON } from '../../../common/schemas/schema.transforms';
import { NO_WHITESPACE_REGEX } from '../../../common/schemas/schema.validators';

// SERVICE-RULE: the seed checks cityId exists.
@Schema({
  timestamps: true,
  collection: 'attractions',
  toJSON: referenceToJSON,
})
export class Attraction {
  @Prop({ type: String, required: true, match: NO_WHITESPACE_REGEX })
  _id: string;

  @Prop({ type: String, required: true, trim: true })
  name: string;

  @Prop({ type: String, ref: 'City', required: true })
  cityId: string;
}

export type AttractionDocument = HydratedDocument<Attraction>;
export const AttractionSchema = SchemaFactory.createForClass(Attraction);

AttractionSchema.index({ cityId: 1, name: 1 });

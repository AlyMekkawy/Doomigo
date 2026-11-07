import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

import { timeZoneValidator } from '../../../common/schemas/schema.validators';

export const airportToJSON = {
  transform: (_doc: unknown, ret: Record<string, any>) => {
    ret.id = ret._id;
    ret.iataCode = ret._id;
    if (ret.cityId) ret.city = ret.cityId;
    if (ret.countryCode) ret.country = ret.countryCode;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
};

// SERVICE-RULE: the seed checks cityId exists and that countryCode equals the city's countryCode.
@Schema({ timestamps: true, collection: 'airports', toJSON: airportToJSON })
export class Airport {
  @Prop({ type: String, required: true, match: /^[A-Z]{3}$/ })
  _id: string;

  @Prop({ type: String, required: true, trim: true })
  name: string;

  @Prop({ type: String, ref: 'City', required: true })
  cityId: string;

  @Prop({ type: String, ref: 'Country', required: true })
  countryCode: string;

  @Prop({ type: String, required: true, validate: timeZoneValidator }) // TODO(VERIFY-17)
  timeZone: string;
}

export type AirportDocument = HydratedDocument<Airport>;
export const AirportSchema = SchemaFactory.createForClass(Airport);

AirportSchema.index({ cityId: 1 });
AirportSchema.index({ countryCode: 1 });
AirportSchema.index({ name: 1 });

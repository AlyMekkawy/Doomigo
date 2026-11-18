import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';

import { calendarDateValidator } from '../../../common/schemas/schema.validators';

/**
 * ITN-18: the exchange rates "fetched once per day from a configured public exchange-rate API
 * and cached in the database". One document per base currency (`_id`, e.g. 'USD'), replaced
 * by each successful fetch; a failed fetch leaves it as it was, so the last rates stay usable
 * ("If the API is unavailable, the last cached rates are used").
 */
@Schema({ collection: 'exchange_rates', versionKey: false })
export class ExchangeRate {
  @Prop({ type: String, required: true, match: /^[A-Z]{3}$/ })
  _id: string;

  // How many units of each currency one unit of the base buys (the base itself is 1).
  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  rates: Record<string, number>;

  // The rate date shown to users (ITN-18): the provider's last update, as a UTC calendar date.
  @Prop({ type: String, required: true, validate: calendarDateValidator })
  rateDate: string;

  @Prop({ type: Date, required: true })
  providerUpdatedAt: Date;

  // When this server last stored them.
  @Prop({ type: Date, required: true })
  fetchedAt: Date;
}

export const ExchangeRateSchema = SchemaFactory.createForClass(ExchangeRate);

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

import { integerValidator } from '../../../common/schemas/schema.validators';
import { MAX_PASSENGERS_PER_BOOKING } from '../../../config/business.constants';

@Schema({ _id: false })
export class PassengerCounts {
  @Prop({ type: Number, required: true, min: 1, validate: integerValidator })
  adults: number;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  children: number;

  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  infants: number;
}

export const PassengerCountsSchema =
  SchemaFactory.createForClass(PassengerCounts);

PassengerCountsSchema.pre('validate', function () {
  if (this.adults + this.children + this.infants > MAX_PASSENGERS_PER_BOOKING) {
    this.invalidate(
      'adults',
      `total passengers must not exceed ${MAX_PASSENGERS_PER_BOOKING}`,
    );
  }
  if (this.infants > this.adults) {
    this.invalidate('infants', 'infants must not exceed adults');
  }
});

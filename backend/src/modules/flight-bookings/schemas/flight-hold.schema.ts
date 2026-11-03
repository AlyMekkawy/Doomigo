import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { CabinClass } from '../../../common/enums/shared.enums';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import { integerValidator } from '../../../common/schemas/schema.validators';
import {
  HoldReleaseReason,
  HoldStatus,
  TripDirection,
  TripType,
} from '../flight-bookings.enums';
import {
  PassengerCounts,
  PassengerCountsSchema,
} from './passenger-counts.schema';

@Schema({ _id: false })
export class FlightHoldItem {
  @Prop({ type: String, enum: Object.values(TripDirection), required: true })
  direction: TripDirection;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Flight', required: true })
  flightId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  cabinId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(CabinClass), required: true })
  cabinClass: CabinClass;

  @Prop({ type: Number, required: true, validate: integerValidator })
  seatCount: number;
}

export const FlightHoldItemSchema =
  SchemaFactory.createForClass(FlightHoldItem);

// SERVICE-RULE: create holds in a transaction: reserve inventory for every item, then insert; never keep a partial hold. Retry on TransientTransactionError.
// SERVICE-RULE: expire holds with the sweep in SCHEMA.md §5.2; do not use a TTL index to delete them.
// SERVICE-RULE: for ROUND_TRIP, the return's origin is the outbound's destination and vice versa, and the return departs after the outbound arrives.
// SERVICE-RULE: every status change is a conditional update on the current status; other transitions return 409 INVALID_STATE_TRANSITION.
@Schema({ timestamps: true, collection: 'flight_holds', toJSON: baseToJSON })
export class FlightHold {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(TripType), required: true })
  tripType: TripType;

  @Prop({ type: [FlightHoldItemSchema], required: true })
  items: FlightHoldItem[];

  @Prop({ type: PassengerCountsSchema, required: true })
  passengerCounts: PassengerCounts;

  @Prop({
    type: String,
    enum: Object.values(HoldStatus),
    required: true,
    default: HoldStatus.ACTIVE,
  })
  status: HoldStatus;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'FlightBooking',
    default: null,
  })
  bookingId: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  releasedAt: Date | null;

  @Prop({
    type: String,
    enum: Object.values(HoldReleaseReason),
    default: null,
  })
  releaseReason: HoldReleaseReason | null;
}

export type FlightHoldDocument = HydratedDocument<FlightHold>;
export const FlightHoldSchema = SchemaFactory.createForClass(FlightHold);

FlightHoldSchema.pre('validate', function () {
  const expectedItems = this.tripType === TripType.ROUND_TRIP ? 2 : 1;
  if (this.items.length !== expectedItems) {
    this.invalidate(
      'items',
      `${this.tripType} requires ${expectedItems} item(s)`,
    );
  }
});

FlightHoldSchema.index({ status: 1, expiresAt: 1 });
FlightHoldSchema.index({ userId: 1, createdAt: -1 });

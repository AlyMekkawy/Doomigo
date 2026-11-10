import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { CabinClass } from '../../../common/enums/shared.enums';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  CURRENCY_REGEX,
  integerValidator,
} from '../../../common/schemas/schema.validators';
import { FlightStatus } from '../flights.enums';

@Schema({ _id: false })
export class CabinFares {
  @Prop({ type: Number, required: true, min: 0, validate: integerValidator })
  adultMinor: number;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    validate: integerValidator,
    default(this: CabinFares) {
      return this.adultMinor;
    },
  })
  childMinor: number;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    validate: integerValidator,
    default(this: CabinFares) {
      return Math.floor(this.adultMinor * 0.1);
    },
  })
  infantMinor: number;
}

export const CabinFaresSchema = SchemaFactory.createForClass(CabinFares);

// Keeps _id: it is :cabinId in the routes.
// SERVICE-RULE: currency must equal BOOKING_CURRENCY; the service rejects any other inventory price.
@Schema()
export class CabinInventory {
  _id: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(CabinClass), required: true })
  cabinClass: CabinClass;

  @Prop({ type: Number, required: true, min: 1, validate: integerValidator })
  capacity: number;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    validate: integerValidator,
    default(this: CabinInventory) {
      return this.capacity;
    },
  })
  seatsAvailable: number;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    default: 0,
    validate: integerValidator,
  })
  heldCount: number;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    default: 0,
    validate: integerValidator,
  })
  confirmedCount: number;

  @Prop({ type: Number, required: true, min: 1, validate: integerValidator })
  priceMinor: number;

  @Prop({ type: CabinFaresSchema, required: true })
  fares: CabinFares;

  @Prop({ type: String, required: true, match: CURRENCY_REGEX })
  currency: string;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    default: 0,
    validate: integerValidator,
  })
  freeBagCount: number;

  @Prop({ type: Number, required: true, min: 0.1, default: 23 })
  maxWeightKgPerBag: number;
}

export const CabinInventorySchema =
  SchemaFactory.createForClass(CabinInventory);

CabinInventorySchema.pre('validate', function () {
  if (
    this.capacity !==
    this.seatsAvailable + this.heldCount + this.confirmedCount
  ) {
    this.invalidate(
      'capacity',
      'capacity must equal seatsAvailable + heldCount + confirmedCount',
    );
  }
});

// SERVICE-RULE: pre('validate') does not run on updateOne/$inc. Every inventory update must keep capacity === seatsAvailable + heldCount + confirmedCount with counters >= 0, using the conditional updates in SCHEMA.md §4.2.
// SERVICE-RULE: on schedule change or cancellation, notify owners, write AuditLog and handle affected bookings per SCHEMA.md §4.2.
@Schema({ timestamps: true, collection: 'flights', toJSON: baseToJSON })
export class Flight {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Airline', required: true })
  airlineId: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, uppercase: true })
  flightNumber: string;

  @Prop({ type: String, ref: 'Airport', required: true, uppercase: true })
  originAirportId: string;

  @Prop({ type: String, ref: 'Airport', required: true, uppercase: true })
  destinationAirportId: string;

  @Prop({
    type: String,
    required: true,
    trim: true,
    match: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/,
  })
  departureLocal: string;

  @Prop({
    type: String,
    required: true,
    trim: true,
    match: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/,
  })
  arrivalLocal: string;

  @Prop({
    type: String,
    required: true,
    trim: true,
    match: /^\d{4}-\d{2}-\d{2}$/,
  })
  departureLocalDate: string;

  @Prop({ type: Date, required: true })
  departureUtc: Date;

  @Prop({ type: Date, required: true })
  arrivalUtc: Date;

  @Prop({
    type: String,
    enum: Object.values(FlightStatus),
    required: true,
    default: FlightStatus.SCHEDULED,
  })
  status: FlightStatus;

  @Prop({ type: [CabinInventorySchema], required: true, default: [] })
  cabins: CabinInventory[];

  @Prop({ type: Date, default: null })
  cancelledAt: Date | null;

  @Prop({ type: String, default: null })
  cancellationReason: string | null;

  @Prop({ type: Date, default: null })
  lastScheduleChangeAt: Date | null;
}

export type FlightDocument = HydratedDocument<Flight>;
export const FlightSchema = SchemaFactory.createForClass(Flight);

FlightSchema.pre('validate', function () {
  if (
    this.originAirportId &&
    this.originAirportId === this.destinationAirportId
  ) {
    this.invalidate(
      'destinationAirportId',
      'destinationAirportId must differ from originAirportId',
    );
  }

  if (this.departureUtc && this.arrivalUtc) {
    if (this.arrivalUtc.getTime() <= this.departureUtc.getTime()) {
      this.invalidate('arrivalUtc', 'arrivalUtc must be after departureUtc');
    }
  }

  if (this.cabins) {
    const cabinClasses = this.cabins.map((cabin) => cabin.cabinClass);
    if (new Set(cabinClasses).size !== cabinClasses.length) {
      this.invalidate('cabins', 'cabins allows one entry per cabinClass');
    }
  }

  if (this.departureLocal && this.departureLocalDate) {
    if (!this.departureLocal.startsWith(this.departureLocalDate)) {
      this.invalidate(
        'departureLocalDate',
        'departureLocalDate must match the date portion of departureLocal',
      );
    }
  }
});

FlightSchema.index({
  originAirportId: 1,
  destinationAirportId: 1,
  status: 1,
  departureUtc: 1,
});
FlightSchema.index({ airlineId: 1, departureUtc: -1 });
FlightSchema.index(
  { airlineId: 1, flightNumber: 1, departureLocalDate: 1 },
  { unique: true },
);
FlightSchema.index({ status: 1, departureUtc: 1 });

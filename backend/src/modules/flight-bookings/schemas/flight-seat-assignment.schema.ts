import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { baseToJSON } from '../../../common/schemas/schema.transforms';
import { SEAT_LABEL_REGEX } from '../seat-map';

// FLT-28 (SCHEMA.md §5.8): the seat one passenger of a flight booking has on one flight of it.
// Only the label lives here; the seat *count* stays in the flight's cabin counters (FLT-22, §4.2),
// which seat selection never changes.
// SERVICE-RULE: written only by FlightSeatsService, in a transaction that also claims the booking
// (a conditional write on it), so a selection can never outlive the booking's expiry.
// SERVICE-RULE: every transition that releases a booking's seats (expiry, FLT-26, FLT-06) deletes
// the booking's assignments in the same transaction; an FLT-27 change deletes those of the flight
// it replaces.
@Schema({
  timestamps: true,
  collection: 'flight_seat_assignments',
  toJSON: baseToJSON,
})
export class FlightSeatAssignment {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Flight', required: true })
  flightId: Types.ObjectId;

  // The booking segment's cabin (never chosen by the client).
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  cabinId: Types.ObjectId;

  // Within the cabin's generated seat map and capacity when it was chosen.
  @Prop({ type: String, required: true, match: SEAT_LABEL_REGEX })
  seat: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'FlightBooking',
    required: true,
  })
  bookingId: Types.ObjectId;

  // The booking passenger's _id.
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  passengerId: Types.ObjectId;
}

export type FlightSeatAssignmentDocument =
  HydratedDocument<FlightSeatAssignment>;
export const FlightSeatAssignmentSchema =
  SchemaFactory.createForClass(FlightSeatAssignment);

// The database-level guarantee that a seat has at most one holder; also serves the seat map.
FlightSeatAssignmentSchema.index(
  { flightId: 1, cabinId: 1, seat: 1 },
  { unique: true },
);
// One seat per passenger per flight; also serves releasing a booking's seats by bookingId.
FlightSeatAssignmentSchema.index(
  { bookingId: 1, passengerId: 1, flightId: 1 },
  { unique: true },
);

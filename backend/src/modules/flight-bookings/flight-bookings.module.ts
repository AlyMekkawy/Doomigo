import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { FlightsModule } from '../flights/flights.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { ReferenceDataModule } from '../reference-data/reference-data.module';
import { FlightBookingsController } from './flight-bookings.controller';
import { FlightCancellationController } from './flight-cancellation.controller';
import { FlightManifestController } from './flight-manifest.controller';
import { FlightManifestService } from './flight-manifest.service';
import { FlightBookingsService } from './flight-bookings.service';
import { FlightChangeHolds } from './flight-change-holds.service';
import { FlightChangeService } from './flight-change.service';
import { FlightCheckoutService } from './flight-checkout.service';
import { FlightSeatsController } from './flight-seats.controller';
import { FlightSeatsService } from './flight-seats.service';
import {
  FlightBookingChange,
  FlightBookingChangeSchema,
} from './schemas/flight-booking-change.schema';
import {
  FlightBooking,
  FlightBookingSchema,
} from './schemas/flight-booking.schema';
import {
  FlightSeatAssignment,
  FlightSeatAssignmentSchema,
} from './schemas/flight-seat-assignment.schema';

@Module({
  imports: [
    // FLT-19/21/22: guards for the booking routes, flights and seats through FlightsService,
    // the BOOKING_EXPIRED notification, and the PAY-01 placeholder hook on expiry.
    AuthModule,
    FlightsModule,
    NotificationsModule,
    PaymentsModule,
    // FLT-23: airport names on the e-ticket.
    ReferenceDataModule,
    MongooseModule.forFeature([
      { name: FlightBooking.name, schema: FlightBookingSchema },
      // FLT-28: which passenger holds which seat.
      { name: FlightSeatAssignment.name, schema: FlightSeatAssignmentSchema },
      // FLT-27: changes of a booked flight (and the holds of those waiting for payment).
      { name: FlightBookingChange.name, schema: FlightBookingChangeSchema },
    ]),
  ],
  // FLT-06: POST /api/flights/:id/cancel, here because it cancels the flight's bookings.
  controllers: [
    FlightBookingsController,
    FlightSeatsController,
    FlightCancellationController,
    // FLT-29: GET /api/flights/:id/bookings and /passengers/export (airline moderator).
    FlightManifestController,
  ],
  providers: [
    FlightBookingsService,
    FlightCheckoutService,
    // FLT-27: change a booked flight.
    FlightChangeHolds,
    FlightChangeService,
    FlightSeatsService,
    FlightManifestService,
  ],
  exports: [FlightBookingsService],
})
export class FlightBookingsModule {}

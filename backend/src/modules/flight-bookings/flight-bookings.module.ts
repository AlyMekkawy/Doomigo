import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { FlightsModule } from '../flights/flights.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { FlightBookingsController } from './flight-bookings.controller';
import { FlightBookingsService } from './flight-bookings.service';
import { FlightCheckoutService } from './flight-checkout.service';
import { FlightSeatsController } from './flight-seats.controller';
import { FlightSeatsService } from './flight-seats.service';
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
    MongooseModule.forFeature([
      { name: FlightBooking.name, schema: FlightBookingSchema },
      // FLT-28: which passenger holds which seat.
      { name: FlightSeatAssignment.name, schema: FlightSeatAssignmentSchema },
    ]),
  ],
  controllers: [FlightBookingsController, FlightSeatsController],
  providers: [FlightBookingsService, FlightCheckoutService, FlightSeatsService],
  exports: [FlightBookingsService],
})
export class FlightBookingsModule {}

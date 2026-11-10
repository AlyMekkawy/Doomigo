import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { AuthModule } from '../auth/auth.module';
import { FlightsModule } from '../flights/flights.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { FlightBookingsController } from './flight-bookings.controller';
import { FlightBookingsService } from './flight-bookings.service';
import { FlightBookingCompletionSweeper } from './flight-booking-completion.sweeper';
import { FlightHoldsSweeper } from './flight-holds.sweeper';
import {
  FlightBooking,
  FlightBookingSchema,
} from './schemas/flight-booking.schema';
import { FlightHold, FlightHoldSchema } from './schemas/flight-hold.schema';

@Module({
  imports: [
    // JwtAuthGuard and RolesGuard for the booking routes.
    AuthModule,
    // FLT-22: seat inventory is reserved and released through FlightsService (ARCHITECTURE §5).
    FlightsModule,
    // GEN-01: BOOKING_EXPIRED when an unpaid booking's hold runs out.
    NotificationsModule,
    MongooseModule.forFeature([
      { name: FlightHold.name, schema: FlightHoldSchema },
      { name: FlightBooking.name, schema: FlightBookingSchema },
    ]),
  ],
  controllers: [FlightBookingsController],
  providers: [
    FlightBookingsService,
    FlightHoldsSweeper,
    FlightBookingCompletionSweeper,
  ],
  exports: [FlightBookingsService],
})
export class FlightBookingsModule {}

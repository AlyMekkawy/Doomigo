import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { FlightsModule } from '../flights/flights.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { FlightBookingsController } from './flight-bookings.controller';
import { FlightBookingsService } from './flight-bookings.service';
import { FlightHoldsController } from './flight-holds.controller';
import { FlightHoldsService } from './flight-holds.service';
import {
  FlightBooking,
  FlightBookingSchema,
} from './schemas/flight-booking.schema';
import { FlightHold, FlightHoldSchema } from './schemas/flight-hold.schema';

@Module({
  imports: [
    // FLT-22: guards for the hold route, seats through FlightsService, BOOKING_EXPIRED.
    AuthModule,
    FlightsModule,
    NotificationsModule,
    MongooseModule.forFeature([
      { name: FlightHold.name, schema: FlightHoldSchema },
      { name: FlightBooking.name, schema: FlightBookingSchema },
    ]),
  ],
  controllers: [FlightBookingsController, FlightHoldsController],
  providers: [FlightBookingsService, FlightHoldsService],
  exports: [FlightBookingsService],
})
export class FlightBookingsModule {}

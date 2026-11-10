import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { HotelsModule } from '../hotels/hotels.module';
import { UsersModule } from '../users/users.module';
import { HotelAvailabilityController } from './hotel-availability.controller';
import { HotelBookingCompletionSweeper } from './hotel-booking-completion.sweeper';
import { HotelBookingsController } from './hotel-bookings.controller';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelDetailsController } from './hotel-details.controller';
import { HotelRoomDeletionController } from './hotel-room-deletion.controller';
import {
  HotelBooking,
  HotelBookingSchema,
} from './schemas/hotel-booking.schema';
import { Review, ReviewSchema } from './schemas/review.schema';

@Module({
  imports: [
    AuthModule,
    HotelsModule,
    UsersModule,
    MongooseModule.forFeature([
      { name: HotelBooking.name, schema: HotelBookingSchema },
      { name: Review.name, schema: ReviewSchema },
    ]),
  ],
  // HotelDetailsController serves GET /api/hotels/:id (HTL-02) here because the
  // reviews it shows are owned by this module; hotel data comes from HotelsService.
  controllers: [
    HotelAvailabilityController,
    HotelBookingsController,
    HotelDetailsController,
    HotelRoomDeletionController,
  ],
  providers: [HotelBookingsService, HotelBookingCompletionSweeper],
  exports: [HotelBookingsService],
})
export class HotelBookingsModule {}

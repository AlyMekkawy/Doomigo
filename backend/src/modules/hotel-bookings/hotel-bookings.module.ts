import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { HotelsModule } from '../hotels/hotels.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { UsersModule } from '../users/users.module';
import { HotelAvailabilityController } from './hotel-availability.controller';
import { HotelBookingsController } from './hotel-bookings.controller';
import { HotelBookingsService } from './hotel-bookings.service';
import { HotelCheckoutService } from './hotel-checkout.service';
import { HotelDetailsController } from './hotel-details.controller';
import { HotelReservationsController } from './hotel-reservations.controller';
import { HotelRoomDeletionController } from './hotel-room-deletion.controller';
import { HotelSearchController } from './hotel-search.controller';
import { ReviewsController } from './reviews.controller';
import {
  HotelBooking,
  HotelBookingSchema,
} from './schemas/hotel-booking.schema';
import { Review, ReviewSchema } from './schemas/review.schema';

@Module({
  imports: [
    AuthModule,
    HotelsModule,
    // HTL-17: the BOOKING_CONFIRMED notification.
    NotificationsModule,
    PaymentsModule,
    UsersModule,
    MongooseModule.forFeature([
      { name: HotelBooking.name, schema: HotelBookingSchema },
      { name: Review.name, schema: ReviewSchema },
    ]),
  ],
  // HotelDetailsController serves GET /api/hotels/:id (HTL-02) here because the
  // reviews it shows are owned by this module; hotel data comes from HotelsService.
  // HotelSearchController (GET /api/hotels/search, HTL-11) must stay before
  // HotelDetailsController so "search" is not read as a hotel id.
  controllers: [
    HotelSearchController,
    HotelAvailabilityController,
    HotelBookingsController,
    HotelDetailsController,
    HotelRoomDeletionController,
    // HTL-22: GET /api/hotels/:id/reservations (moderator).
    HotelReservationsController,
    // HTL-23: PATCH / DELETE /api/reviews/:id (the author's own review).
    ReviewsController,
  ],
  providers: [HotelBookingsService, HotelCheckoutService],
  exports: [HotelBookingsService],
})
export class HotelBookingsModule {}

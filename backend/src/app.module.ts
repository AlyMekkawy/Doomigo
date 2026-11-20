import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';

import { envValidationSchema } from './config/env.validation';
import { HealthModule } from './health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { FlightsModule } from './modules/flights/flights.module';
import { FlightBookingsModule } from './modules/flight-bookings/flight-bookings.module';
import { HotelsModule } from './modules/hotels/hotels.module';
import { HotelBookingsModule } from './modules/hotel-bookings/hotel-bookings.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { ItinerariesModule } from './modules/itineraries/itineraries.module';
import { BlogModule } from './modules/blog/blog.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AdministrationModule } from './modules/administration/administration.module';
import { FavouritesModule } from './modules/favourites/favourites.module';
import { ReferenceDataModule } from './modules/reference-data/reference-data.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: envValidationSchema,
      envFilePath: '.env',
    }),

    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.getOrThrow<string>('MONGODB_URI'),
      }),
    }),

    // FLT-22: the flight hold expiry sweep (HOLD_SWEEP_CRON). Not registered in tests, so no
    // job runs there; tests call the sweep directly.
    ...(process.env.NODE_ENV === 'test' ? [] : [ScheduleModule.forRoot()]),

    HealthModule,

    AuthModule,

    UsersModule,

    FlightsModule,

    FlightBookingsModule,

    HotelsModule,

    HotelBookingsModule,

    PaymentsModule,

    ItinerariesModule,

    BlogModule,

    FavouritesModule,

    NotificationsModule,

    AdministrationModule,

    ReferenceDataModule,
  ],
})
export class AppModule {}

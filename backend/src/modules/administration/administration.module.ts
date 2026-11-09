import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { FlightsModule } from '../flights/flights.module';
import { FlightBookingsModule } from '../flight-bookings/flight-bookings.module';
import { HotelBookingsModule } from '../hotel-bookings/hotel-bookings.module';
import { HotelsModule } from '../hotels/hotels.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AdminAccountsController } from './admin-accounts.controller';
import { AdminBookingsController } from './admin-bookings.controller';
import { AdminProvidersController } from './admin-providers.controller';
import { AdministrationController } from './administration.controller';
import { AdministrationService } from './administration.service';
import { AuditService } from './audit.service';
import { AuditLog, AuditLogSchema } from './schemas/audit-log.schema';
import {
  ContentReport,
  ContentReportSchema,
} from './schemas/content-report.schema';

@Module({
  imports: [
    AuthModule,
    FlightBookingsModule,
    HotelBookingsModule,
    // ACC-13: a new moderator's airline or hotel must exist and be active.
    FlightsModule,
    HotelsModule,
    // GEN-01: account suspension / reactivation notifications (ACC-16, ACC-15).
    NotificationsModule,
    MongooseModule.forFeature([
      { name: ContentReport.name, schema: ContentReportSchema },
      { name: AuditLog.name, schema: AuditLogSchema },
    ]),
  ],
  controllers: [
    AdministrationController,
    AdminAccountsController,
    AdminBookingsController,
    AdminProvidersController,
  ],
  providers: [AdministrationService, AuditService],
  exports: [AuditService],
})
export class AdministrationModule {}

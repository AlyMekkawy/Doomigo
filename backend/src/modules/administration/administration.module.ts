import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { FlightBookingsModule } from '../flight-bookings/flight-bookings.module';
import { HotelBookingsModule } from '../hotel-bookings/hotel-bookings.module';
import { HotelsModule } from '../hotels/hotels.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { BlogModule } from '../blog/blog.module';
import { ItinerariesModule } from '../itineraries/itineraries.module';
import { AdminAccountsController } from './admin-accounts.controller';
import { AdminReportsController } from './admin-reports.controller';
import { ContentReportsService } from './content-reports.service';
import { ReportsController } from './reports.controller';
import { AdminBookingsController } from './admin-bookings.controller';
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
    HotelsModule,
    // GEN-09 / GEN-10: reports reach posts, comments, reviews and itineraries through these.
    BlogModule,
    ItinerariesModule,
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
    AdminReportsController,
    ReportsController,
  ],
  providers: [AdministrationService, AuditService, ContentReportsService],
  exports: [AuditService],
})
export class AdministrationModule {}

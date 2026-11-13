import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MailModule } from '../../common/mail/mail.module';
import { AuthModule } from '../auth/auth.module';
import { FlightsModule } from '../flights/flights.module';
import { FlightBookingsModule } from '../flight-bookings/flight-bookings.module';
import { HotelBookingsModule } from '../hotel-bookings/hotel-bookings.module';
import { HotelsModule } from '../hotels/hotels.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { BlogModule } from '../blog/blog.module';
import { ItinerariesModule } from '../itineraries/itineraries.module';
import { AdminAccountsController } from './admin-accounts.controller';
import { AdminAuditLogsController } from './admin-audit-logs.controller';
import { AdminReportsController } from './admin-reports.controller';
import { ContentReportsService } from './content-reports.service';
import { ReportsController } from './reports.controller';
import { AdminBookingsController } from './admin-bookings.controller';
import { AdminProvidersController } from './admin-providers.controller';
import { AdministrationController } from './administration.controller';
import { AdministrationService } from './administration.service';
import { AuditService } from './audit.service';
import { ProviderAuditRegistrar } from './provider-audit.registrar';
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
    // GEN-09 / GEN-10: reports reach posts, comments, reviews and itineraries through these.
    BlogModule,
    ItinerariesModule,
    // GEN-01: account suspension / reactivation notifications (ACC-16, ACC-15).
    NotificationsModule,
    // GEN-01-b: the ACC-13 moderator invitation email.
    MailModule,
    // SCHEMA.md §7.4: LATE_PAYMENT_AUTO_REFUND entries through ProviderAuditRegistrar.
    PaymentsModule,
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
    AdminReportsController,
    ReportsController,
    // GEN-07: read-only audit log.
    AdminAuditLogsController,
  ],
  providers: [
    AdministrationService,
    AuditService,
    ContentReportsService,
    // GEN-07: lets flights and hotels write audit entries (airline/hotel creation, FLT-05).
    ProviderAuditRegistrar,
  ],
  exports: [AuditService],
})
export class AdministrationModule {}

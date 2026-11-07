import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { FlightBookingsModule } from '../flight-bookings/flight-bookings.module';
import { HotelBookingsModule } from '../hotel-bookings/hotel-bookings.module';
import { HotelsModule } from '../hotels/hotels.module';
import { AdminAccountsController } from './admin-accounts.controller';
import { AdminAuditLogsController } from './admin-audit-logs.controller';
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
    MongooseModule.forFeature([
      { name: ContentReport.name, schema: ContentReportSchema },
      { name: AuditLog.name, schema: AuditLogSchema },
    ]),
  ],
  controllers: [
    AdministrationController,
    AdminAccountsController,
    AdminBookingsController,
    AdminAuditLogsController,
  ],
  providers: [AdministrationService, AuditService],
  exports: [AuditService],
})
export class AdministrationModule {}

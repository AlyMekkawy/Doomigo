import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { MailModule } from '../../common/mail/mail.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import {
  Notification,
  NotificationSchema,
} from './schemas/notification.schema';

@Module({
  imports: [
    // JwtAuthGuard for the user routes; UsersService (through AuthModule's re-export of
    // UsersModule) for the recipients' email addresses (GEN-01-b).
    AuthModule,
    // GEN-01-b: the GEN-01 notifications are also emailed.
    MailModule,
    MongooseModule.forFeature([
      { name: Notification.name, schema: NotificationSchema },
    ]),
  ],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  // GEN-01: other modules inject NotificationsService to notify users of events.
  exports: [NotificationsService],
})
export class NotificationsModule {}

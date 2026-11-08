import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types, isValidObjectId } from 'mongoose';

import { Paginated } from '../../common/dto/pagination-query.dto';
import { BookingType } from '../payments/payments.enums';
import { ProviderType } from '../users/users.enums';
import { NotificationType } from './notifications.enums';
import { Notification } from './schemas/notification.schema';

/*
 * GEN-01: in-app notifications. Other modules import NotificationsModule, inject this
 * service and call notify() / notifyMany() when the event happens:
 *
 *   confirmed                                    FLT-23, HTL-17   BOOKING_CONFIRMED
 *   cancelled by airline                         FLT-06           FLIGHT_CANCELLED
 *   schedule change                              FLT-05           FLIGHT_SCHEDULE_CHANGED
 *   refund                                       PAY-03           REFUND_ISSUED
 *   moderator suspension + provider deactivation ACC-15           ACCOUNT_SUSPENDED / PROVIDER_DEACTIVATED
 *   user suspension                              ACC-16           ACCOUNT_SUSPENDED (required by GEN-01)
 *   user cancellation                            FLT-26, HTL-21   BOOKING_CANCELLED, sent even when the
 *                                                                 refund is 0% (PAY-03 only notifies on refunds)
 *
 * UsersModule must not import NotificationsModule (NotificationsModule -> AuthModule ->
 * UsersModule would be a cycle): send suspension notifications from AdministrationModule.
 */

// Bounded payload (schema SERVICE-RULE): ids the frontend needs to link to the subject.
// A type alias (not an interface) so it fits the schema's Record<string, unknown> field.
export type NotificationPayload = {
  bookingType?: BookingType;
  bookingId?: string;
  flightId?: string;
  providerType?: ProviderType;
  providerId?: string;
};

export interface NotifyInput {
  type: NotificationType;
  title: string;
  message: string;
  payload?: NotificationPayload;
}

export interface NotificationView {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  payload: NotificationPayload | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface ListNotificationsInput {
  page: number;
  limit: number;
  unreadOnly?: boolean;
}

type UserId = Types.ObjectId | string;

const toObjectId = (id: UserId): Types.ObjectId =>
  typeof id === 'string' ? new Types.ObjectId(id) : id;

type StoredNotification = Notification & {
  _id: Types.ObjectId;
  createdAt: Date;
};

// Another user's notification looks exactly like a missing one, so ids are not revealed.
const notificationNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Notification not found',
  });

const toView = (row: StoredNotification): NotificationView => ({
  id: row._id.toString(),
  type: row.type,
  title: row.title,
  message: row.message,
  payload: (row.payload as NotificationPayload | undefined) ?? null,
  readAt: row.readAt ?? null,
  createdAt: row.createdAt,
});

@Injectable()
export class NotificationsService {
  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<Notification>,
  ) {}

  async notify(userId: UserId, input: NotifyInput): Promise<void> {
    await this.notificationModel.create({
      userId: toObjectId(userId),
      ...input,
    });
  }

  // One insert for events with many recipients (schedule change, provider deactivation).
  async notifyMany(userIds: UserId[], input: NotifyInput): Promise<void> {
    const unique = [...new Set(userIds.map((id) => id.toString()))];
    if (unique.length === 0) return;
    await this.notificationModel.insertMany(
      unique.map((id) => ({ userId: toObjectId(id), ...input })),
    );
  }

  async listForUser(
    userId: UserId,
    input: ListNotificationsInput,
  ): Promise<Paginated<NotificationView>> {
    const filter: QueryFilter<Notification> = {
      userId: toObjectId(userId),
    };
    if (input.unreadOnly) filter.readAt = null;

    const [rows, total] = await Promise.all([
      this.notificationModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((input.page - 1) * input.limit)
        .limit(input.limit)
        .lean<StoredNotification[]>()
        .exec(),
      this.notificationModel.countDocuments(filter).exec(),
    ]);

    return {
      items: rows.map(toView),
      page: input.page,
      limit: input.limit,
      total,
    };
  }

  unreadCount(userId: UserId): Promise<number> {
    return this.notificationModel
      .countDocuments({ userId: toObjectId(userId), readAt: null })
      .exec();
  }

  // Idempotent: a notification that is already read keeps its first readAt.
  async markRead(userId: UserId, id: string): Promise<NotificationView> {
    if (!isValidObjectId(id)) throw notificationNotFound();
    const owned = {
      _id: new Types.ObjectId(id),
      userId: toObjectId(userId),
    };

    const updated = await this.notificationModel
      .findOneAndUpdate(
        { ...owned, readAt: null },
        { $set: { readAt: new Date() } },
        { returnDocument: 'after' },
      )
      .lean<StoredNotification>()
      .exec();
    if (updated) return toView(updated);

    const alreadyRead = await this.notificationModel
      .findOne(owned)
      .lean<StoredNotification>()
      .exec();
    if (!alreadyRead) throw notificationNotFound();
    return toView(alreadyRead);
  }

  async markAllRead(userId: UserId): Promise<{ updated: number }> {
    const result = await this.notificationModel
      .updateMany(
        { userId: toObjectId(userId), readAt: null },
        { $set: { readAt: new Date() } },
      )
      .exec();
    return { updated: result.modifiedCount };
  }
}

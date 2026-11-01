import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  MAX_NOTIFICATION_MESSAGE_LENGTH,
  MAX_NOTIFICATION_TITLE_LENGTH,
} from '../../../config/business.constants';
import { NotificationType } from '../notifications.enums';

// SERVICE-RULE: keep payload bounded, e.g. { bookingType, bookingId }.
@Schema({ timestamps: true, collection: 'notifications', toJSON: baseToJSON })
export class Notification {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({
    type: String,
    enum: Object.values(NotificationType), // TODO(VERIFY-16)
    required: true,
  })
  type: NotificationType;

  @Prop({
    type: String,
    required: true,
    maxlength: MAX_NOTIFICATION_TITLE_LENGTH,
  })
  title: string;

  @Prop({
    type: String,
    required: true,
    maxlength: MAX_NOTIFICATION_MESSAGE_LENGTH,
  })
  message: string;

  @Prop({ type: Object })
  payload?: Record<string, unknown>;

  @Prop({ type: Date, default: null })
  readAt: Date | null;
}

export type NotificationDocument = HydratedDocument<Notification>;
export const NotificationSchema = SchemaFactory.createForClass(Notification);

NotificationSchema.index({ userId: 1, readAt: 1, createdAt: -1 });

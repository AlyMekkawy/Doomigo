import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { baseToJSON } from '../../../common/schemas/schema.transforms';

// SERVICE-RULE: POST like is idempotent: on a duplicate key, return 200 and do not increment likeCount. DELETE decrements only if a document was deleted.
@Schema({ timestamps: true, collection: 'likes', toJSON: baseToJSON })
export class Like {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'BlogPost',
    required: true,
  })
  postId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  // Set by timestamps.
  createdAt: Date;
}

export type LikeDocument = HydratedDocument<Like>;
export const LikeSchema = SchemaFactory.createForClass(Like);

LikeSchema.index({ postId: 1, userId: 1 }, { unique: true });
LikeSchema.index({ userId: 1, createdAt: -1 });

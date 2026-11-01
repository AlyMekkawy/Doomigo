import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import {
  Moderation,
  ModerationSchema,
} from '../../../common/schemas/moderation.schema';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import { MAX_COMMENT_BODY_LENGTH } from '../../../config/business.constants';

// SERVICE-RULE: the post must be PUBLISHED and visible; only the author edits, and the author or an admin deletes.
@Schema({ timestamps: true, collection: 'comments', toJSON: baseToJSON })
export class Comment {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'BlogPost',
    required: true,
  })
  postId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  authorUserId: Types.ObjectId;

  @Prop({ type: String, required: true, maxlength: MAX_COMMENT_BODY_LENGTH })
  body: string;

  @Prop({ type: ModerationSchema, required: true, default: () => ({}) })
  moderation: Moderation;

  @Prop({ type: Date, default: null })
  editedAt: Date | null;
}

export type CommentDocument = HydratedDocument<Comment>;
export const CommentSchema = SchemaFactory.createForClass(Comment);

CommentSchema.index({ postId: 1, createdAt: 1 });
CommentSchema.index({ authorUserId: 1 });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { Image, ImageSchema } from '../../../common/schemas/image.schema';
import {
  Moderation,
  ModerationSchema,
} from '../../../common/schemas/moderation.schema';
import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  integerValidator,
  maxArraySize,
} from '../../../common/schemas/schema.validators';
import {
  MAX_BLOG_BODY_LENGTH,
  MAX_BLOG_TITLE_LENGTH,
  MAX_IMAGES_PER_ENTITY,
  MAX_TAGS_PER_POST,
  MAX_TAG_LENGTH,
} from '../../../config/business.constants';
import { BlogPostStatus } from '../blog.enums';

// SERVICE-RULE: public reads require status PUBLISHED and not hidden; drafts are visible only to their author.
// SERVICE-RULE: change likeCount and commentCount with $inc in the same transaction as the Like or Comment write.
// SERVICE-RULE: deleting a post deletes its comments and likes and resolves its open reports; an admin delete writes AuditLog CONTENT_DELETED with an excerpt.
@Schema({ timestamps: true, collection: 'blog_posts', toJSON: baseToJSON })
export class BlogPost {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  authorUserId: Types.ObjectId;

  @Prop({ type: String, required: true, maxlength: MAX_BLOG_TITLE_LENGTH })
  title: string;

  @Prop({ type: String, required: true })
  slug: string;

  @Prop({ type: String, required: true, maxlength: MAX_BLOG_BODY_LENGTH })
  body: string;

  @Prop({
    type: String,
    enum: Object.values(BlogPostStatus),
    required: true,
    default: BlogPostStatus.DRAFT,
  })
  status: BlogPostStatus;

  @Prop({ type: Date, default: null })
  publishedAt: Date | null;

  @Prop({
    type: [
      { type: String, trim: true, lowercase: true, maxlength: MAX_TAG_LENGTH },
    ],
    default: [],
    validate: maxArraySize(MAX_TAGS_PER_POST),
  })
  tags: string[];

  @Prop({
    type: [ImageSchema],
    default: [],
    validate: maxArraySize(MAX_IMAGES_PER_ENTITY),
  })
  images: Image[];

  @Prop({
    type: Number,
    required: true,
    default: 0,
    min: 0,
    validate: integerValidator,
  })
  likeCount: number;

  @Prop({
    type: Number,
    required: true,
    default: 0,
    min: 0,
    validate: integerValidator,
  })
  commentCount: number;

  // BLG-13 (bonus): itinerary linked by the author, set through PATCH /api/posts/:id.
  // Rules: SCHEMA.md §9.1, enforced in BlogService.
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Itinerary', default: null })
  itineraryId: Types.ObjectId | null;

  @Prop({ type: ModerationSchema, required: true, default: () => ({}) })
  moderation: Moderation;
}

export type BlogPostDocument = HydratedDocument<BlogPost>;
export const BlogPostSchema = SchemaFactory.createForClass(BlogPost);

BlogPostSchema.pre('validate', function () {
  this.tags = [...new Set(this.tags)];
});

BlogPostSchema.index({ slug: 1 }, { unique: true });
BlogPostSchema.index({
  status: 1,
  'moderation.isHidden': 1,
  publishedAt: -1,
});
BlogPostSchema.index({ tags: 1, status: 1, publishedAt: -1 });
BlogPostSchema.index({ authorUserId: 1, status: 1, publishedAt: -1 });
BlogPostSchema.index({ title: 'text', body: 'text', tags: 'text' });

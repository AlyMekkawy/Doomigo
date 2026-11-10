import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { baseToJSON } from '../../../common/schemas/schema.transforms';
import {
  MAX_REPORT_DETAILS_LENGTH,
  MAX_REPORT_EXCERPT_LENGTH,
} from '../../../config/business.constants';
import {
  ReportReason,
  ReportStatus,
  ReportTargetType,
  ResolutionAction,
} from '../administration.enums';

// SERVICE-RULE: the target must exist when reported, and users cannot report their own content (CANNOT_REPORT_OWN_CONTENT).
// SERVICE-RULE: resolving a report writes AuditLog REPORT_RESOLVED; hiding or deleting the target resolves its other OPEN reports with the same action.
@Schema({ timestamps: true, collection: 'content_reports', toJSON: baseToJSON })
export class ContentReport {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  reporterUserId: Types.ObjectId;

  @Prop({
    type: String,
    enum: Object.values(ReportTargetType), // TODO(VERIFY-14)
    required: true,
  })
  targetType: ReportTargetType;

  // Points at the collection named by targetType, so it has no single ref.
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  targetId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  targetOwnerId: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
    maxlength: MAX_REPORT_EXCERPT_LENGTH,
  })
  targetExcerpt: string;

  @Prop({
    type: String,
    enum: Object.values(ReportReason), // TODO(VERIFY-14)
    required: true,
  })
  reason: ReportReason;

  @Prop({ type: String, maxlength: MAX_REPORT_DETAILS_LENGTH })
  details?: string;

  @Prop({
    type: String,
    enum: Object.values(ReportStatus),
    required: true,
    default: ReportStatus.OPEN,
  })
  status: ReportStatus;

  @Prop({
    type: String,
    enum: Object.values(ResolutionAction),
    default: null,
  })
  resolutionAction: ResolutionAction | null;

  @Prop({ type: String, default: null })
  resolutionNote: string | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  reviewedBy: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  reviewedAt: Date | null;
}

export type ContentReportDocument = HydratedDocument<ContentReport>;
export const ContentReportSchema = SchemaFactory.createForClass(ContentReport);

ContentReportSchema.pre('validate', function () {
  if (this.status === ReportStatus.RESOLVED && this.resolutionAction == null) {
    this.invalidate(
      'resolutionAction',
      'resolutionAction is required when the report is RESOLVED',
    );
  }
});

ContentReportSchema.index({ status: 1, createdAt: -1 });
ContentReportSchema.index({ targetType: 1, targetId: 1 });
// GEN-09: a user reports an item at most once, whatever happened to the report. Named, so it
// builds next to the earlier OPEN-only index of the same keys on databases that already have
// it (that one is then redundant and can be dropped).
ContentReportSchema.index(
  { reporterUserId: 1, targetType: 1, targetId: 1 },
  { unique: true, name: 'one_report_per_user_and_item' },
);

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { baseToJSON } from '../../../common/schemas/schema.transforms';
import { AuditAction, AuditActorRole } from '../administration.enums';

// SERVICE-RULE: audit_logs is append-only; AuditService never updates or deletes entries.
// SERVICE-RULE: keep metadata bounded to a before/after summary or a deleted-content excerpt.
@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'audit_logs',
  toJSON: baseToJSON,
})
export class AuditLog {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  actorUserId: Types.ObjectId | null;

  @Prop({ type: String, enum: Object.values(AuditActorRole), required: true })
  actorRole: AuditActorRole;

  @Prop({
    type: String,
    enum: Object.values(AuditAction), // TODO(VERIFY-15)
    required: true,
  })
  action: AuditAction;

  @Prop({ type: String, required: true })
  targetType: string;

  // Points at the collection named by targetType, so it has no single ref.
  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  targetId: Types.ObjectId | null;

  @Prop({ type: Object })
  metadata?: Record<string, unknown>;

  @Prop({ type: String, default: null })
  ip: string | null;

  // Set by timestamps. A required @Prop here would fail validation before timestamps run.
  createdAt: Date;
}

export type AuditLogDocument = HydratedDocument<AuditLog>;
export const AuditLogSchema = SchemaFactory.createForClass(AuditLog);

AuditLogSchema.index({ createdAt: -1 });
AuditLogSchema.index({ actorUserId: 1, createdAt: -1 });
AuditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });
AuditLogSchema.index({ action: 1, createdAt: -1 });

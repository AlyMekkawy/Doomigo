import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { baseToJSON } from '../../../common/schemas/schema.transforms';
import { AuditAction, AuditActorRole } from '../administration.enums';

// SERVICE-RULE: audit_logs is append-only; AuditService never updates or deletes entries,
// and the hooks at the end of this file reject every update and delete made through the
// model (GEN-07).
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

// GEN-07: entries can only be inserted (create, insertMany, insert-only bulkWrite). Every
// update, replace and delete through the model throws. Raw driver calls (Model.collection.*)
// skip Mongoose middleware, so nothing in src may use them on audit_logs.
const appendOnly = (operation: string): Error =>
  new Error(`audit_logs is append-only: ${operation} is not allowed`);

// Query middleware. findByIdAndUpdate / findByIdAndDelete run as findOneAndUpdate /
// findOneAndDelete.
const BLOCKED_QUERIES = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const;
for (const operation of BLOCKED_QUERIES) {
  AuditLogSchema.pre(operation, { query: true, document: false }, function () {
    throw appendOnly(operation);
  });
}

// doc.updateOne() / doc.deleteOne() are document middleware, separate from the query hooks.
AuditLogSchema.pre(
  ['updateOne', 'deleteOne'],
  { document: true, query: false },
  function () {
    throw appendOnly('document update or delete');
  },
);

// Saving a document that is already stored is an update; only the first save inserts.
AuditLogSchema.pre('save', function () {
  if (!this.isNew) throw appendOnly('save on an existing entry');
});

// Model.bulkWrite, and Model.bulkSave (which runs through bulkWrite): inserts only.
AuditLogSchema.pre('bulkWrite', function (ops: unknown) {
  const insertsOnly =
    Array.isArray(ops) &&
    ops.every(
      (op) =>
        typeof op === 'object' &&
        op !== null &&
        Object.keys(op).length === 1 &&
        'insertOne' in op,
    );
  if (!insertsOnly) throw appendOnly('bulkWrite with an update or delete');
});

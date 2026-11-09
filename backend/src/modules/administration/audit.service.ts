import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';

import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditLog } from './schemas/audit-log.schema';

export interface AuditEntry {
  actorUserId: Types.ObjectId | string | null;
  actorRole: AuditActorRole;
  action: AuditAction;
  targetType: string;
  targetId: Types.ObjectId | string | null;
  // Bounded summary only. Never passwords, tokens or other secrets.
  metadata?: Record<string, unknown>;
  ip?: string | null;
}

// Append-only audit trail (SCHEMA.md §2.3). Exported for every module that records
// administrative or sensitive actions; it never updates or deletes entries.
@Injectable()
export class AuditService {
  constructor(
    @InjectModel(AuditLog.name) private readonly auditModel: Model<AuditLog>,
  ) {}

  // `session`: written in the caller's transaction, so the action and its audit entry are
  // saved together or not at all (GEN-07).
  async record(entry: AuditEntry, session?: ClientSession): Promise<void> {
    await this.auditModel.create(
      [
        {
          actorUserId: entry.actorUserId
            ? new Types.ObjectId(entry.actorUserId)
            : null,
          actorRole: entry.actorRole,
          action: entry.action,
          targetType: entry.targetType,
          targetId: entry.targetId ? new Types.ObjectId(entry.targetId) : null,
          metadata: entry.metadata,
          ip: entry.ip ?? null,
        },
      ],
      { session },
    );
  }
}

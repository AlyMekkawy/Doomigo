import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { AuditAction, AuditActorRole } from './administration.enums';
import { AuditLog } from './schemas/audit-log.schema';

const DAY_MS = 24 * 60 * 60 * 1000;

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

// GEN-07: filters for the admin audit log (already validated by ListAuditLogsQueryDto).
export interface ListAuditLogsInput {
  page: number;
  limit: number;
  action?: AuditAction;
  actorUserId?: string;
  targetType?: string;
  targetId?: string;
  from?: string; // YYYY-MM-DD, inclusive
  to?: string; // YYYY-MM-DD, inclusive
}

// One stored entry with ids as strings.
export interface AuditLogRecord {
  id: string;
  actorUserId: string | null;
  actorRole: AuditActorRole;
  action: AuditAction;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  ip: string | null;
  createdAt: Date;
}

type StoredAuditLog = AuditLog & { _id: Types.ObjectId };

// Append-only audit trail (SCHEMA.md §2.3, GEN-07). Exported for every module that records
// administrative or sensitive actions; it never updates or deletes entries, and the schema
// hooks reject any attempt to.
//
// Who records what (call record() only after the action succeeded):
// - ACC-15 / ACC-16: ACCOUNT_SUSPENDED / ACCOUNT_REACTIVATED (targetType 'USER'), and
//   provider deactivation. AuditAction has no provider value yet; ACC-15 adds it.
// - ACC-13: MODERATOR_CREATED (targetType 'USER').
// - GEN-10: CONTENT_HIDDEN / CONTENT_DELETED (deleted-content excerpt in metadata) and
//   REPORT_RESOLVED.
// - ACC-07a: ADMIN_PASSWORD_RESET (already wired in AdminAccountsController).
@Injectable()
export class AuditService {
  constructor(
    @InjectModel(AuditLog.name) private readonly auditModel: Model<AuditLog>,
  ) {}

  async record(entry: AuditEntry): Promise<void> {
    await this.auditModel.create({
      actorUserId: entry.actorUserId
        ? new Types.ObjectId(entry.actorUserId)
        : null,
      actorRole: entry.actorRole,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId ? new Types.ObjectId(entry.targetId) : null,
      metadata: entry.metadata,
      ip: entry.ip ?? null,
    });
  }

  // GEN-07: newest entries first; every filter is backed by an index on audit_logs.
  async list(input: ListAuditLogsInput): Promise<Paginated<AuditLogRecord>> {
    const filter: QueryFilter<AuditLog> = {};
    if (input.action) filter.action = input.action;
    if (input.actorUserId)
      filter.actorUserId = new Types.ObjectId(input.actorUserId);
    if (input.targetType) filter.targetType = input.targetType;
    if (input.targetId) filter.targetId = new Types.ObjectId(input.targetId);
    if (input.from || input.to) {
      filter.createdAt = {
        ...(input.from && { $gte: new Date(`${input.from}T00:00:00.000Z`) }),
        // `to` is inclusive, so the bound is the start of the following day.
        ...(input.to && {
          $lt: new Date(Date.parse(`${input.to}T00:00:00.000Z`) + DAY_MS),
        }),
      };
    }

    const [rows, total] = await Promise.all([
      this.auditModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((input.page - 1) * input.limit)
        .limit(input.limit)
        .lean<StoredAuditLog[]>()
        .exec(),
      this.auditModel.countDocuments(filter).exec(),
    ]);

    return {
      items: rows.map((row) => ({
        id: row._id.toString(),
        actorUserId: row.actorUserId?.toString() ?? null,
        actorRole: row.actorRole,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId?.toString() ?? null,
        metadata: row.metadata ?? null,
        ip: row.ip ?? null,
        createdAt: row.createdAt,
      })),
      page: input.page,
      limit: input.limit,
      total,
    };
  }
}

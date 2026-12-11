import type {
  AuditAction,
  AuditActorRole,
  AuditLogEntry,
  AuditLogsPage,
} from "../domain/audit-log.types.ts";

export type AdminAuditLogItemDto = {
  id: string;
  actor: {
    id: string | null;
    role: AuditActorRole;
    name: string | null;
    email: string | null;
  };
  action: AuditAction;
  targetType: string;
  targetId: string | null;
  targetName?: string | null;
  metadata: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
};

export type PaginatedAuditLogsDto = {
  items: AdminAuditLogItemDto[];
  page: number;
  limit: number;
  total: number;
};

/** Maps a raw AdminAuditLogItemDto into an AuditLogEntry domain model. */
export function mapAuditLogDto(dto: AdminAuditLogItemDto): AuditLogEntry {
  return {
    id: dto.id,
    actor: {
      id: dto.actor?.id ?? null,
      role: dto.actor?.role ?? "SYSTEM",
      name: dto.actor?.name ?? null,
      email: dto.actor?.email ?? null,
    },
    action: dto.action,
    targetType: dto.targetType,
    targetId: dto.targetId ?? null,
    targetName: dto.targetName ?? null,
    metadata: dto.metadata ?? null,
    ip: dto.ip ?? null,
    createdAt: dto.createdAt,
  };
}

/** Maps a paginated audit log DTO payload into AuditLogsPage. */
export function mapPaginatedAuditLogsDto(dto: PaginatedAuditLogsDto): AuditLogsPage {
  return {
    items: Array.isArray(dto.items) ? dto.items.map(mapAuditLogDto) : [],
    page: dto.page,
    limit: dto.limit,
    total: dto.total,
  };
}

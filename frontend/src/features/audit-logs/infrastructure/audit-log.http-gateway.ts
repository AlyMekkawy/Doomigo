import type { ApiInit } from "../../../lib/api.ts";
import type { AuditLogsReadPort } from "../application/audit-log.port.ts";
import type { AuditLogsPage, ListAuditLogsQuery } from "../domain/audit-log.types.ts";
import { mapPaginatedAuditLogsDto, type PaginatedAuditLogsDto } from "./audit-log.mapper.ts";

export type HttpRequest = <T = void>(path: string, init?: ApiInit) => Promise<T>;

/** HTTP adapter for AuditLogsReadPort over GET /api/admin/audit-logs (GEN-07). Failures stay the ApiError from lib/api. */
export function createAuditLogsHttpGateway(request: HttpRequest): AuditLogsReadPort {
  return {
    async listAuditLogs(query: ListAuditLogsQuery): Promise<AuditLogsPage> {
      const dto = await request<PaginatedAuditLogsDto>("/admin/audit-logs", {
        query: {
          page: query.page,
          limit: query.limit,
          action: query.action,
          actorUserId: query.actorUserId,
          targetType: query.targetType,
          targetId: query.targetId,
          from: query.from,
          to: query.to,
        },
      });
      return mapPaginatedAuditLogsDto(dto);
    },
  };
}

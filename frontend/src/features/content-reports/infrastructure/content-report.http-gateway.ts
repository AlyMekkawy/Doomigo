import type { ApiInit } from "../../../lib/api.ts";
import type { ContentReportsPort } from "../application/content-report.port.ts";
import {
  mapPaginatedReportsDto,
  mapReportDto,
  type PaginatedReportsDto,
  type ReportViewDto,
} from "./content-report.mapper.ts";

export type HttpRequest = <T = void>(path: string, init?: ApiInit) => Promise<T>;

/** HTTP adapter over GET and PATCH /api/admin/reports (GEN-10). Failures stay the ApiError from lib/api. */
export function createContentReportsHttpGateway(request: HttpRequest): ContentReportsPort {
  return {
    async listReports(query) {
      const dto = await request<PaginatedReportsDto>("/admin/reports", {
        query: {
          status: query.status,
          targetType: query.targetType,
          page: query.page,
          limit: query.limit,
        },
      });
      return mapPaginatedReportsDto(dto);
    },
    async resolveReport(id, action, note) {
      const dto = await request<ReportViewDto>(`/admin/reports/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: note ? { action, note } : { action },
      });
      return mapReportDto(dto);
    },
  };
}

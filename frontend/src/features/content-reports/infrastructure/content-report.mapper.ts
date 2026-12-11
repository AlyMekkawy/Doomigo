import type {
  ContentReport,
  ContentReportsPage,
  ContentReportStatus,
  ReportReason,
  ReportTargetType,
  ResolutionAction,
} from "../domain/content-report.types.ts";

/** AdminReportView from backend/src/modules/administration/content-reports.service.ts. Dates arrive as ISO strings. */
export type ReportViewDto = {
  id: string;
  targetType: ReportTargetType;
  targetId: string;
  targetOwnerId: string;
  targetExcerpt: string;
  reason: ReportReason;
  details?: string | null;
  status: ContentReportStatus;
  reporterUserId: string;
  reporterName?: string | null;
  targetOwnerName?: string | null;
  reviewerName?: string | null;
  resolutionAction?: ResolutionAction | null;
  resolutionNote?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
};

export type PaginatedReportsDto = {
  items: ReportViewDto[];
  page: number;
  limit: number;
  total: number;
};

export function mapReportDto(dto: ReportViewDto): ContentReport {
  return {
    id: dto.id,
    targetType: dto.targetType,
    targetId: dto.targetId,
    targetOwnerId: dto.targetOwnerId,
    targetExcerpt: dto.targetExcerpt ?? "",
    reason: dto.reason,
    details: dto.details ?? null,
    status: dto.status,
    reporterUserId: dto.reporterUserId,
    reporterName: dto.reporterName ?? null,
    targetOwnerName: dto.targetOwnerName ?? null,
    reviewerName: dto.reviewerName ?? null,
    resolutionAction: dto.resolutionAction ?? null,
    resolutionNote: dto.resolutionNote ?? null,
    reviewedBy: dto.reviewedBy ?? null,
    reviewedAt: dto.reviewedAt ?? null,
    createdAt: dto.createdAt,
  };
}

export function mapPaginatedReportsDto(dto: PaginatedReportsDto): ContentReportsPage {
  return {
    items: Array.isArray(dto.items) ? dto.items.map(mapReportDto) : [],
    page: dto.page,
    limit: dto.limit,
    total: dto.total,
  };
}

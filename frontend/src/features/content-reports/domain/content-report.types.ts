/** Mirrors backend/src/modules/administration/administration.enums.ts (GEN-09, GEN-10). */
export type ReportTargetType = "BLOG_POST" | "COMMENT" | "REVIEW" | "ITINERARY";

export type ReportReason =
  | "SPAM"
  | "HARASSMENT"
  | "HATE"
  | "INAPPROPRIATE"
  | "MISINFORMATION"
  | "OTHER";

export type ContentReportStatus = "OPEN" | "RESOLVED";

export type ResolutionAction = "DISMISSED" | "HIDDEN" | "DELETED";

export type ContentReport = {
  id: string;
  targetType: ReportTargetType;
  targetId: string;
  targetOwnerId: string;
  /** First 500 characters of the content, taken when it was reported. */
  targetExcerpt: string;
  reason: ReportReason;
  details: string | null;
  status: ContentReportStatus;
  reporterUserId: string;
  /** Null when the account no longer exists. */
  reporterName: string | null;
  targetOwnerName: string | null;
  reviewerName: string | null;
  resolutionAction: ResolutionAction | null;
  resolutionNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
};

export type ContentReportsPage = {
  items: ContentReport[];
  page: number;
  limit: number;
  total: number;
};

export type ListContentReportsQuery = {
  page: number;
  limit: number;
  status: ContentReportStatus;
  targetType?: ReportTargetType;
};

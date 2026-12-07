import type {
  ContentReport,
  ContentReportStatus,
  ListContentReportsQuery,
  ReportReason,
  ReportTargetType,
  ResolutionAction,
} from "./content-report.types.ts";

export const CONTENT_REPORTS_PATH = "/manage/reports";
export const DEFAULT_REPORTS_PAGE = 1;
/** GEN-05: lists paginate at 10. */
export const REPORTS_PAGE_SIZE = 10;
/** ResolveReportDto.note @MaxLength(500). */
export const MAX_NOTE_LENGTH = 500;

type Tone = "success" | "warning" | "danger" | "info" | "neutral";

export const TARGET_TYPE_LABELS: Record<ReportTargetType, string> = {
  BLOG_POST: "Story",
  COMMENT: "Comment",
  REVIEW: "Hotel review",
  ITINERARY: "Itinerary",
};
/** For sentences: "No open reports about stories". */
export const TARGET_TYPE_PLURALS: Record<ReportTargetType, string> = {
  BLOG_POST: "stories",
  COMMENT: "comments",
  REVIEW: "hotel reviews",
  ITINERARY: "itineraries",
};
export const TARGET_TYPES = Object.keys(TARGET_TYPE_LABELS) as ReportTargetType[];

export const REASON_LABELS: Record<ReportReason, string> = {
  SPAM: "Spam",
  HARASSMENT: "Harassment",
  HATE: "Hate speech",
  INAPPROPRIATE: "Inappropriate",
  MISINFORMATION: "Misinformation",
  OTHER: "Other",
};

export const RESOLUTION_DISPLAY: Record<ResolutionAction, { label: string; tone: Tone }> = {
  DISMISSED: { label: "Dismissed", tone: "neutral" },
  HIDDEN: { label: "Content hidden", tone: "warning" },
  DELETED: { label: "Content deleted", tone: "danger" },
};

/** Toast title after a decision succeeds. */
export const RESOLUTION_DONE: Record<ResolutionAction, string> = {
  DISMISSED: "Report dismissed",
  HIDDEN: "Content hidden",
  DELETED: "Content deleted",
};

const STATUSES: ContentReportStatus[] = ["OPEN", "RESOLVED"];

export type RawContentReportsSearchParams = {
  status?: string | string[];
  type?: string | string[];
  page?: string | string[] | number;
};

function firstParam(value: string | string[] | number | undefined): string | undefined {
  if (typeof value === "number") return String(value);
  return Array.isArray(value) ? value[0] : value;
}

function parsePage(raw: string | undefined): number {
  if (!raw) return DEFAULT_REPORTS_PAGE;
  const parsed = Number(raw.trim());
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : DEFAULT_REPORTS_PAGE;
}

/** URL search params → a valid GET /api/admin/reports query. Unknown values fall back to Open, all types, page 1. */
export function normalizeContentReportsQuery(
  raw: RawContentReportsSearchParams = {},
): ListContentReportsQuery {
  const rawStatus = firstParam(raw.status)?.trim().toUpperCase();
  const status = STATUSES.includes(rawStatus as ContentReportStatus)
    ? (rawStatus as ContentReportStatus)
    : "OPEN";
  const rawType = firstParam(raw.type)?.trim().toUpperCase();
  const targetType = TARGET_TYPES.includes(rawType as ReportTargetType)
    ? (rawType as ReportTargetType)
    : undefined;
  return { page: parsePage(firstParam(raw.page)), limit: REPORTS_PAGE_SIZE, status, targetType };
}

/** The page's URL for a query. Defaults are left out; parsing the URL gives the query back. */
export function buildContentReportsHref(query: ListContentReportsQuery): string {
  const params = new URLSearchParams();
  if (query.status !== "OPEN") params.set("status", query.status.toLowerCase());
  if (query.targetType) params.set("type", query.targetType.toLowerCase());
  if (query.page > DEFAULT_REPORTS_PAGE) params.set("page", String(query.page));
  const qs = params.toString();
  return qs ? `${CONTENT_REPORTS_PATH}?${qs}` : CONTENT_REPORTS_PATH;
}

export function lastReportsPage(total: number, limit: number): number {
  return Math.max(1, Math.ceil(total / limit));
}

/**
 * After a decision the list is fetched again. Open the report that now sits where the resolved one was,
 * else the one before it, else nothing. Reports that were still in the list keep their place.
 */
export function nextSelectionAfter(
  before: ContentReport[],
  after: ContentReport[],
  resolvedId: string,
): string | null {
  if (after.length === 0) return null;
  const index = before.findIndex((r) => r.id === resolvedId);
  if (index < 0) return after[0].id;
  // The first report after the resolved one that is still open.
  const afterIds = new Set(after.map((r) => r.id));
  for (const candidate of before.slice(index + 1)) {
    if (afterIds.has(candidate.id)) return candidate.id;
  }
  // Nothing after it survived: the report now at that position (new arrivals), else the last one.
  return after[Math.min(index, after.length - 1)].id;
}

/** "507f1f77bcf86cd799439011" → "…439011" for compact display; the full id stays in the title attribute. */
export function shortId(id: string): string {
  return id.length > 8 ? `…${id.slice(-6)}` : id;
}

/** First non-empty line of the excerpt, for the list row. */
export function excerptPreview(excerpt: string): string {
  const line = excerpt.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? "";
  // Rows stay about two lines, as in M-18 (90 characters).
  return line.length > 90 ? `${line.slice(0, 90).trimEnd()}…` : line;
}

/** Public routes where an admin can see the content in context. Comments and reviews have no route of their own. */
export function contextHref(report: Pick<ContentReport, "targetType" | "targetId">): string | null {
  if (report.targetType === "BLOG_POST") return `/stories/${report.targetId}`;
  if (report.targetType === "ITINERARY") return `/itineraries/${report.targetId}`;
  return null;
}

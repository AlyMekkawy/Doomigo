import type {
  AuditAction,
  AuditActor,
  AuditActorRole,
  ListAuditLogsQuery,
} from "./audit-log.types.ts";

export const DEFAULT_AUDIT_LOGS_PAGE = 1;
export const DEFAULT_AUDIT_LOGS_LIMIT = 10;
export const MAX_AUDIT_LOGS_LIMIT = 100;
export const MAX_TARGET_TYPE_LENGTH = 50;

const MONGO_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  MODERATOR_CREATED: "Moderator created",
  ACCOUNT_SUSPENDED: "Account suspended",
  ACCOUNT_REACTIVATED: "Account reactivated",
  PROVIDER_DEACTIVATED: "Provider deactivated",
  PROVIDER_REACTIVATED: "Provider reactivated",
  ADMIN_PASSWORD_RESET: "Password reset",
  REPORT_RESOLVED: "Report resolved",
  CONTENT_HIDDEN: "Content hidden",
  CONTENT_UNHIDDEN: "Content unhidden",
  CONTENT_DELETED: "Content deleted",
  BOOKING_CANCELLED_BY_ADMIN: "Booking cancelled (admin)",
  FLIGHT_CANCELLED: "Flight cancelled",
  FLIGHT_SCHEDULE_CHANGED: "Flight schedule changed",
  POLICY_UPDATED: "Policy updated",
  REFUND_ISSUED: "Refund issued",
  LATE_PAYMENT_AUTO_REFUND: "Late payment auto-refund",
  PROVIDER_CREATED: "Provider created",
};

export const AUDIT_ACTIONS = Object.keys(AUDIT_ACTION_LABELS) as AuditAction[];

export const AUDIT_ACTOR_ROLE_LABELS: Record<AuditActorRole, string> = {
  ADMIN: "Admin",
  AIRLINE_MODERATOR: "Airline moderator",
  HOTEL_MODERATOR: "Hotel moderator",
  TRAVELER: "Traveler",
  SYSTEM: "System",
};

export const AUDIT_TARGET_TYPE_LABELS: Record<string, string> = {
  USER: "User",
  HOTEL: "Hotel",
  AIRLINE: "Airline",
  FLIGHT: "Flight",
  FLIGHT_BOOKING: "Flight booking",
  HOTEL_BOOKING: "Hotel booking",
  CONTENT_REPORT: "Content report",
  BLOG_POST: "Blog post",
  COMMENT: "Comment",
  REVIEW: "Review",
  ITINERARY: "Itinerary",
};

export type RawAuditLogsSearchParams = {
  action?: string | string[];
  actorUserId?: string | string[];
  targetType?: string | string[];
  targetId?: string | string[];
  from?: string | string[];
  to?: string | string[];
  page?: string | string[] | number;
  limit?: string | string[] | number;
};

function firstParam(value: string | string[] | number | undefined): string | undefined {
  if (typeof value === "number") return String(value);
  return Array.isArray(value) ? value[0] : value;
}

function parsePositiveInt(raw: string | undefined, fallback: number, max?: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return max !== undefined && parsed > max ? max : parsed;
}

export function isMongoObjectId(value: string): boolean {
  return MONGO_ID_REGEX.test(value.trim());
}

export function isRealCalendarDate(value: string): boolean {
  const match = CALENDAR_DATE_REGEX.exec(value.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return false;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day >= 1 && day <= maxDay;
}

/** Normalizes URL search parameters into a valid GET /api/admin/audit-logs query (GEN-05, GEN-07). */
export function normalizeAuditLogsQuery(raw: RawAuditLogsSearchParams): ListAuditLogsQuery {
  const rawAction = firstParam(raw.action)?.trim().toUpperCase();
  const action = AUDIT_ACTIONS.includes(rawAction as AuditAction)
    ? (rawAction as AuditAction)
    : undefined;

  const rawActor = firstParam(raw.actorUserId)?.trim();
  const actorUserId = rawActor && isMongoObjectId(rawActor) ? rawActor : undefined;

  const rawTargetType = firstParam(raw.targetType)?.trim();
  const targetType =
    rawTargetType && rawTargetType.length <= MAX_TARGET_TYPE_LENGTH
      ? rawTargetType.toUpperCase()
      : undefined;

  const rawTargetId = firstParam(raw.targetId)?.trim();
  const targetId = rawTargetId && isMongoObjectId(rawTargetId) ? rawTargetId : undefined;

  const rawFrom = firstParam(raw.from)?.trim();
  const from = rawFrom && isRealCalendarDate(rawFrom) ? rawFrom : undefined;

  const rawTo = firstParam(raw.to)?.trim();
  const validTo = rawTo && isRealCalendarDate(rawTo) ? rawTo : undefined;
  const to = validTo && (!from || validTo >= from) ? validTo : undefined;

  return {
    page: parsePositiveInt(firstParam(raw.page), DEFAULT_AUDIT_LOGS_PAGE),
    limit: parsePositiveInt(firstParam(raw.limit), DEFAULT_AUDIT_LOGS_LIMIT, MAX_AUDIT_LOGS_LIMIT),
    action,
    actorUserId,
    targetType,
    targetId,
    from,
    to,
  };
}

/** The page's URL for a query. Default page and limit are left out; parsing the URL gives the query back. */
export function buildAuditLogsHref(query: ListAuditLogsQuery): string {
  const params = new URLSearchParams();
  if (query.action) params.set("action", query.action);
  if (query.targetType) params.set("targetType", query.targetType);
  if (query.actorUserId) params.set("actorUserId", query.actorUserId);
  if (query.targetId) params.set("targetId", query.targetId);
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.page !== DEFAULT_AUDIT_LOGS_PAGE) params.set("page", String(query.page));
  if (query.limit !== DEFAULT_AUDIT_LOGS_LIMIT) params.set("limit", String(query.limit));
  const qs = params.toString();
  return qs ? `/manage/audit-logs?${qs}` : "/manage/audit-logs";
}

/** Last page that has entries (1 when there are none). */
export function lastAuditLogsPage(total: number, limit: number): number {
  return Math.max(1, Math.ceil(total / limit));
}

/** The typed filters, applied together on submit. Action and target type are selects and apply at once. */
export type AuditFilterDraft = {
  actorUserId: string;
  targetId: string;
  from: string;
  to: string;
};

export type AuditFilterErrors = Partial<Record<keyof AuditFilterDraft, string>>;

/** Validates interactive filter fields before querying (GEN-02). */
export function validateAuditFilterDraft(draft: AuditFilterDraft): AuditFilterErrors {
  const errors: AuditFilterErrors = {};

  const actor = draft.actorUserId.trim();
  if (actor && !isMongoObjectId(actor)) {
    errors.actorUserId = "Enter a valid 24-character user ID.";
  }

  const targetId = draft.targetId.trim();
  if (targetId && !isMongoObjectId(targetId)) {
    errors.targetId = "Enter a valid 24-character record ID.";
  }

  const from = draft.from.trim();
  if (from && !isRealCalendarDate(from)) {
    errors.from = "Use format YYYY-MM-DD.";
  }

  const to = draft.to.trim();
  if (to && !isRealCalendarDate(to)) {
    errors.to = "Use format YYYY-MM-DD.";
  } else if (from && to && isRealCalendarDate(from) && to < from) {
    errors.to = "End date cannot be before start date.";
  }

  return errors;
}

export function formatAuditActionLabel(action: AuditAction): string {
  return AUDIT_ACTION_LABELS[action] ?? action;
}

export function formatAuditRoleLabel(role: AuditActorRole): string {
  return AUDIT_ACTOR_ROLE_LABELS[role] ?? role;
}

export function formatTargetTypeLabel(targetType: string): string {
  const key = targetType.trim().toUpperCase();
  if (AUDIT_TARGET_TYPE_LABELS[key]) return AUDIT_TARGET_TYPE_LABELS[key];
  return key
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
}

export function formatAuditActorPrimary(actor: AuditActor): string {
  if (actor.role === "SYSTEM") return "System";
  return actor.name || actor.email || (actor.id ? `User ${actor.id.slice(-6)}` : "Unknown actor");
}

export function formatShortObjectId(id: string | null): string {
  if (!id) return "—";
  return id.length > 8 ? `…${id.slice(-6)}` : id;
}

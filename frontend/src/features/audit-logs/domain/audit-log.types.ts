export type AuditActorRole =
  | "TRAVELER"
  | "ADMIN"
  | "AIRLINE_MODERATOR"
  | "HOTEL_MODERATOR"
  | "SYSTEM";

export type AuditAction =
  | "MODERATOR_CREATED"
  | "ACCOUNT_SUSPENDED"
  | "ACCOUNT_REACTIVATED"
  | "PROVIDER_DEACTIVATED"
  | "PROVIDER_REACTIVATED"
  | "ADMIN_PASSWORD_RESET"
  | "REPORT_RESOLVED"
  | "CONTENT_HIDDEN"
  | "CONTENT_UNHIDDEN"
  | "CONTENT_DELETED"
  | "BOOKING_CANCELLED_BY_ADMIN"
  | "FLIGHT_CANCELLED"
  | "FLIGHT_SCHEDULE_CHANGED"
  | "POLICY_UPDATED"
  | "REFUND_ISSUED"
  | "LATE_PAYMENT_AUTO_REFUND"
  | "PROVIDER_CREATED";

export type AuditActor = {
  id: string | null;
  role: AuditActorRole;
  name: string | null;
  email: string | null;
};

export type AuditLogEntry = {
  id: string;
  actor: AuditActor;
  action: AuditAction;
  targetType: string;
  targetId: string | null;
  /** The account or provider's name, or an excerpt of the content. */
  targetName: string | null;
  metadata: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
};

export type AuditLogsPage = {
  items: AuditLogEntry[];
  page: number;
  limit: number;
  total: number;
};

export type ListAuditLogsQuery = {
  page: number;
  limit: number;
  action?: AuditAction;
  actorUserId?: string;
  targetType?: string;
  targetId?: string;
  from?: string;
  to?: string;
};

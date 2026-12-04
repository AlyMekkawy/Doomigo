/**
 * Single source for showing backend status enums in the UI.
 * Mirrors backend enums (backend/src/common/enums/shared.enums.ts, users.enums.ts,
 * administration.enums.ts, blog.enums.ts). If the backend adds a value, add it here —
 * never render raw enum strings like PENDING_PAYMENT on screen.
 */
import type { IconName } from "@/src/components/ui/Icon";

export type Tone = "success" | "warning" | "danger" | "info" | "neutral";
export type StatusDisplay = { label: string; tone: Tone; icon: IconName };

export type BookingStatus = "PENDING_PAYMENT" | "CONFIRMED" | "EXPIRED" | "CANCELLED" | "COMPLETED";
export type PaymentStatus = "PENDING" | "PROCESSING" | "SUCCEEDED" | "FAILED" | "CANCELED" | "EXPIRED";
export type AccountStatus = "ACTIVE" | "SUSPENDED" | "DEACTIVATED";
export type ReportStatus = "OPEN" | "RESOLVED";
export type BlogPostStatus = "DRAFT" | "PUBLISHED";
export type FlightStatus = "SCHEDULED" | "DEPARTED" | "CANCELLED";

export const STATUS_DISPLAY = {
  booking: {
    PENDING_PAYMENT: { label: "Awaiting payment", tone: "warning", icon: "clock" },
    CONFIRMED: { label: "Confirmed", tone: "success", icon: "check" },
    COMPLETED: { label: "Completed", tone: "neutral", icon: "flag" },
    CANCELLED: { label: "Cancelled", tone: "danger", icon: "close" },
    EXPIRED: { label: "Hold expired", tone: "neutral", icon: "hourglass" },
  },
  payment: {
    PENDING: { label: "Not paid yet", tone: "warning", icon: "clock" },
    PROCESSING: { label: "Processing", tone: "info", icon: "clock" },
    SUCCEEDED: { label: "Paid", tone: "success", icon: "check" },
    FAILED: { label: "Payment failed", tone: "danger", icon: "warning" },
    CANCELED: { label: "Payment cancelled", tone: "neutral", icon: "close" },
    EXPIRED: { label: "Payment expired", tone: "neutral", icon: "hourglass" },
  },
  account: {
    ACTIVE: { label: "Active", tone: "success", icon: "check" },
    SUSPENDED: { label: "Suspended", tone: "danger", icon: "ban" },
    DEACTIVATED: { label: "Deactivated", tone: "neutral", icon: "close" },
  },
  report: {
    OPEN: { label: "Open", tone: "warning", icon: "flag" },
    RESOLVED: { label: "Resolved", tone: "success", icon: "check" },
  },
  blogPost: {
    DRAFT: { label: "Draft", tone: "neutral", icon: "pen" },
    PUBLISHED: { label: "Published", tone: "success", icon: "check" },
  },
  flight: {
    SCHEDULED: { label: "Scheduled", tone: "info", icon: "plane" },
    DEPARTED: { label: "Departed", tone: "neutral", icon: "check" },
    CANCELLED: { label: "Cancelled", tone: "danger", icon: "close" },
  },
} as const satisfies {
  booking: Record<BookingStatus, StatusDisplay>;
  payment: Record<PaymentStatus, StatusDisplay>;
  account: Record<AccountStatus, StatusDisplay>;
  report: Record<ReportStatus, StatusDisplay>;
  blogPost: Record<BlogPostStatus, StatusDisplay>;
  flight: Record<FlightStatus, StatusDisplay>;
};

export type StatusKind = keyof typeof STATUS_DISPLAY;
type StatusOf<K extends StatusKind> = keyof (typeof STATUS_DISPLAY)[K];

export function statusDisplay<K extends StatusKind>(kind: K, status: StatusOf<K>): StatusDisplay {
  return STATUS_DISPLAY[kind][status] as StatusDisplay;
}

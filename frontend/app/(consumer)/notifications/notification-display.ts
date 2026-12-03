import type { IconName } from "@/src/components/ui";
import { formatDate, formatTime } from "@/src/lib/format";

/** One item of GET /api/notifications. */
export type Notification = {
  id: string;
  type: string;
  title: string;
  message: string;
  payload: { bookingType?: string; bookingId?: string } | null;
  readAt: string | null;
  createdAt: string;
};

// One concept, one icon (06-iconography). Mirrors backend NotificationType; a new type falls back to the bell.
const ICONS: Record<string, IconName> = {
  BOOKING_CONFIRMED: "ticket",
  BOOKING_CANCELLED: "ticket",
  BOOKING_EXPIRED: "ticket",
  BOOKING_CHANGED: "plane",
  FLIGHT_SCHEDULE_CHANGED: "plane",
  FLIGHT_CANCELLED: "plane",
  PAYMENT_FAILED: "card",
  REFUND_ISSUED: "card",
  ACCOUNT_SUSPENDED: "shield",
  ACCOUNT_REACTIVATED: "shield",
  PASSWORD_RESET_BY_ADMIN: "shield",
  PROVIDER_DEACTIVATED: "building",
  PROVIDER_REACTIVATED: "building",
  CONTENT_MODERATED: "flag",
  REVIEW_ELIGIBLE: "star",
  REVIEW_REPLIED: "star",
};

export function notificationIcon(type: string): IconName {
  return ICONS[type] ?? "bell";
}

/**
 * The related booking's page (C-13), or undefined. A FLIGHT_CHANGE payload carries the id of a
 * flight change, not of a booking, so it gets no link.
 */
export function bookingHref({ payload }: Notification): string | undefined {
  if (!payload?.bookingId) return undefined;
  const kind = payload.bookingType === "FLIGHT" ? "flight" : payload.bookingType === "HOTEL" ? "hotel" : null;
  return kind ? `/bookings/${kind}/${encodeURIComponent(payload.bookingId)}` : undefined;
}

/** In the viewer's own time zone: "14:35" today, "Tue 3 Mar" this year, "Tue 3 Mar 2025" before that. */
export function notificationTime(createdAt: string, now: Date = new Date()): string {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const day = formatDate(createdAt, timeZone);
  const today = formatDate(now, timeZone);
  if (day === today) return formatTime(createdAt, timeZone);
  const year = today.slice(-5); // " 2026"
  return day.endsWith(year) ? day.slice(0, -year.length) : day;
}

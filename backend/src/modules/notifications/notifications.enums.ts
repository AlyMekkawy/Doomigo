export enum NotificationType {
  // TODO(VERIFY-16)
  BOOKING_CONFIRMED = 'BOOKING_CONFIRMED',
  BOOKING_CANCELLED = 'BOOKING_CANCELLED',
  BOOKING_EXPIRED = 'BOOKING_EXPIRED',
  // FLT-27: the traveler moved a flight booking to another flight (in-app only: GEN-01 does not
  // list it).
  BOOKING_CHANGED = 'BOOKING_CHANGED',
  PAYMENT_FAILED = 'PAYMENT_FAILED',
  REFUND_ISSUED = 'REFUND_ISSUED',
  FLIGHT_SCHEDULE_CHANGED = 'FLIGHT_SCHEDULE_CHANGED',
  FLIGHT_CANCELLED = 'FLIGHT_CANCELLED',
  ACCOUNT_SUSPENDED = 'ACCOUNT_SUSPENDED',
  ACCOUNT_REACTIVATED = 'ACCOUNT_REACTIVATED',
  // GEN-01 / ACC-15: a hotel or airline was deactivated (or reactivated) by an admin.
  PROVIDER_DEACTIVATED = 'PROVIDER_DEACTIVATED',
  PROVIDER_REACTIVATED = 'PROVIDER_REACTIVATED',
  PASSWORD_RESET_BY_ADMIN = 'PASSWORD_RESET_BY_ADMIN',
  CONTENT_MODERATED = 'CONTENT_MODERATED',
  REVIEW_ELIGIBLE = 'REVIEW_ELIGIBLE',
  // HTL-26: the hotel replied to the guest's review (in-app only).
  REVIEW_REPLIED = 'REVIEW_REPLIED',
}

// GEN-01-b: the GEN-01 notifications are also sent by email. GEN-01 lists booking
// confirmation, cancellation and refund, flight schedule change, and account or provider
// suspension; the other types stay in-app only.
export const EMAILED_NOTIFICATION_TYPES: ReadonlySet<NotificationType> =
  new Set([
    NotificationType.BOOKING_CONFIRMED,
    NotificationType.BOOKING_CANCELLED,
    NotificationType.FLIGHT_CANCELLED,
    NotificationType.REFUND_ISSUED,
    NotificationType.FLIGHT_SCHEDULE_CHANGED,
    NotificationType.ACCOUNT_SUSPENDED,
    NotificationType.PROVIDER_DEACTIVATED,
  ]);

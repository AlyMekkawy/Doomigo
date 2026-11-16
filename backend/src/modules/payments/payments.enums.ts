export enum BookingType {
  FLIGHT = 'FLIGHT',
  HOTEL = 'HOTEL',
}

export enum PaymentEventSource {
  API = 'API',
  WEBHOOK = 'WEBHOOK',
  SWEEP = 'SWEEP',
}

// PAY-03: "show its status (Pending, Refunded, Failed)", named as requirements.md names them.
export enum RefundStatus {
  PENDING = 'PENDING',
  REFUNDED = 'REFUNDED',
  FAILED = 'FAILED',
}

export enum RefundReason {
  USER_CANCELLATION = 'USER_CANCELLATION',
  PROVIDER_CANCELLATION = 'PROVIDER_CANCELLATION',
  ADMIN = 'ADMIN',
  LATE_PAYMENT_NO_INVENTORY = 'LATE_PAYMENT_NO_INVENTORY',
  // A second successful payment for a booking another payment already paid.
  DUPLICATE_PAYMENT = 'DUPLICATE_PAYMENT',
}

export enum StripeEventStatus {
  RECEIVED = 'RECEIVED',
  PROCESSED = 'PROCESSED',
  FAILED = 'FAILED',
}

// How a booking of each type is called in user-facing messages.
export const BOOKING_LABEL: Record<BookingType, string> = {
  [BookingType.FLIGHT]: 'flight booking',
  [BookingType.HOTEL]: 'hotel reservation',
};

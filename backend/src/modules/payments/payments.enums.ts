export enum BookingType {
  FLIGHT = 'FLIGHT',
  HOTEL = 'HOTEL',
}

export enum PaymentEventSource {
  API = 'API',
  WEBHOOK = 'WEBHOOK',
  SWEEP = 'SWEEP',
}

export enum RefundStatus {
  PENDING = 'PENDING',
  SUCCEEDED = 'SUCCEEDED',
  FAILED = 'FAILED',
}

export enum RefundReason {
  USER_CANCELLATION = 'USER_CANCELLATION',
  PROVIDER_CANCELLATION = 'PROVIDER_CANCELLATION',
  ADMIN = 'ADMIN',
  LATE_PAYMENT_NO_INVENTORY = 'LATE_PAYMENT_NO_INVENTORY',
}

export enum StripeEventStatus {
  RECEIVED = 'RECEIVED',
  PROCESSED = 'PROCESSED',
  FAILED = 'FAILED',
}

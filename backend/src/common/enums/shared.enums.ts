export enum Role {
  TRAVELER = 'TRAVELER',
  ADMIN = 'ADMIN',
  AIRLINE_MODERATOR = 'AIRLINE_MODERATOR',
  HOTEL_MODERATOR = 'HOTEL_MODERATOR',
}

export enum CabinClass {
  ECONOMY = 'ECONOMY',
  PREMIUM_ECONOMY = 'PREMIUM_ECONOMY',
  BUSINESS = 'BUSINESS',
  FIRST = 'FIRST',
}

// GEN-11: both flight bookings and hotel reservations use every status (lifecycle in
// flight-bookings/booking-lifecycle.ts).
export enum BookingStatus {
  PENDING_PAYMENT = 'PENDING_PAYMENT',
  CONFIRMED = 'CONFIRMED',
  EXPIRED = 'EXPIRED',
  CANCELLED = 'CANCELLED',
  COMPLETED = 'COMPLETED',
}

// FLT-15 / HTL-12: the direction of a search sort.
export enum SortOrder {
  ASC = 'ASC',
  DESC = 'DESC',
}

export enum PaymentStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  SUCCEEDED = 'SUCCEEDED',
  FAILED = 'FAILED',
  CANCELED = 'CANCELED',
  EXPIRED = 'EXPIRED',
}

export enum TripType {
  ONE_WAY = 'ONE_WAY',
  ROUND_TRIP = 'ROUND_TRIP',
}

export enum TripDirection {
  OUTBOUND = 'OUTBOUND',
  RETURN = 'RETURN',
}

export enum PassengerType {
  ADULT = 'ADULT',
  CHILD = 'CHILD',
  INFANT = 'INFANT',
}

export enum FlightCancelledBy {
  USER = 'USER',
  AIRLINE = 'AIRLINE',
  ADMIN = 'ADMIN',
  SYSTEM = 'SYSTEM',
}

// FLT-25: the groups a user's flight bookings are listed in (as HTL-20's for reservations).
export enum FlightBookingGroup {
  UPCOMING = 'UPCOMING',
  PAST = 'PAST',
  CANCELLED = 'CANCELLED',
}

export enum PriceLineKind {
  FARE = 'FARE',
  EXTRA_BAG = 'EXTRA_BAG',
}

// FLT-27: a change of one flight of a Confirmed booking (flight_booking_changes). The booking
// itself stays Confirmed throughout (GEN-11); only the change has this small lifecycle:
//   PENDING_PAYMENT -> APPLIED (the fare difference was paid) or EXPIRED (not paid within the
//   hold, replaced by a newer change, or the booking or its new flight was cancelled);
//   a change costing nothing more is stored APPLIED at once.
export enum FlightChangeStatus {
  PENDING_PAYMENT = 'PENDING_PAYMENT',
  APPLIED = 'APPLIED',
  EXPIRED = 'EXPIRED',
}

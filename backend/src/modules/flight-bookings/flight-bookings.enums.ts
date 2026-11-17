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

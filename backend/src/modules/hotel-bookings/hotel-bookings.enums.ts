export enum HotelCancelledBy {
  USER = 'USER',
  HOTEL = 'HOTEL',
  ADMIN = 'ADMIN',
  SYSTEM = 'SYSTEM',
}

// HTL-20: the groups a user's hotel reservations are listed in.
export enum HotelBookingGroup {
  UPCOMING = 'UPCOMING',
  PAST = 'PAST',
  CANCELLED = 'CANCELLED',
}

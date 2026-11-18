export enum RoomStatus {
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE',
}

export enum AvailabilityStatus {
  AVAILABLE = 'AVAILABLE',
  BLOCKED = 'BLOCKED',
  HELD = 'HELD',
  BOOKED = 'BOOKED',
}

// HTL-12: what hotel search results can be sorted by. NAME is the HTL-11 order; PRICE is the
// price per night of the hotel's cheapest qualifying room; RATING is the average rating.
export enum HotelSearchSortBy {
  NAME = 'NAME',
  PRICE = 'PRICE',
  RATING = 'RATING',
}

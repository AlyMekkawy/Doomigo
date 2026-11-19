export enum Visibility {
  PRIVATE = 'PRIVATE',
  PUBLIC = 'PUBLIC',
}

export enum BudgetCategory {
  FOOD = 'FOOD',
  ACCOMMODATION = 'ACCOMMODATION',
  LOCAL_TRANSPORT = 'LOCAL_TRANSPORT',
  ACTIVITY = 'ACTIVITY',
}

export enum TransportMode {
  FLIGHT = 'FLIGHT',
  TRAIN = 'TRAIN',
  BUS = 'BUS',
  CAR = 'CAR',
  FERRY = 'FERRY',
  OTHER = 'OTHER',
}

// ITN-27: the kind of booking linked to an itinerary day.
export enum LinkedBookingType {
  FLIGHT = 'FLIGHT',
  HOTEL = 'HOTEL',
}

// ITN-26: the flight search from an itinerary is one-way or a round trip (FLT-12(a)).
export enum ItineraryFlightTripType {
  ONE_WAY = 'ONE_WAY',
  ROUND_TRIP = 'ROUND_TRIP',
}

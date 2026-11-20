// FLT-30: a flight is Scheduled, Cancelled or Departed, and nothing else. It becomes Departed
// once its departure time has passed; only Scheduled flights are searchable, editable or bookable.
export enum FlightStatus {
  SCHEDULED = 'SCHEDULED',
  CANCELLED = 'CANCELLED',
  DEPARTED = 'DEPARTED',
}

// FLT-15: what flight search results can be sorted by. PRICE is the lowest per-person fare among
// the cabins a result lists; DURATION is arrival minus departure, compared in UTC.
export enum FlightSearchSortBy {
  PRICE = 'PRICE',
  DURATION = 'DURATION',
  DEPARTURE_TIME = 'DEPARTURE_TIME',
}

// FLT-15: the direction of the sort (shared with HTL-12).
export { SortOrder } from '../../common/enums/shared.enums';

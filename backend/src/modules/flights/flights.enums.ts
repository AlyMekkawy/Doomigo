// FLT-30: a flight is Scheduled, Cancelled or Departed, and nothing else. It becomes Departed
// once its departure time has passed; only Scheduled flights are searchable, editable or bookable.
export enum FlightStatus {
  SCHEDULED = 'SCHEDULED',
  CANCELLED = 'CANCELLED',
  DEPARTED = 'DEPARTED',
}

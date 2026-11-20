import type { PaymentStatus } from '../../common/enums/shared.enums';
import { toLocalFlightTime } from '../flights/utils/flight-time.util';
import type { StoredChange } from './flight-change-holds.service';
import type {
  BookingFlightTime,
  BookingSummary,
  StoredBooking,
} from './flight-checkout.service';
import { FlightChangeStatus, TripDirection } from './flight-bookings.enums';

// Views shared by the booking details (FlightCheckoutService) and FLT-27 changes
// (FlightChangeService), kept apart so neither service imports the other's file at run time.

export const flightTime = (utc: Date, timeZone: string): BookingFlightTime => ({
  utc,
  ...toLocalFlightTime(utc, timeZone),
});

// The booked flights as the details and the list (FLT-25) show them: snapshot data, each time in
// its airport's local time zone (GEN-06).
export const toSegmentViews = (
  segments: StoredBooking['segments'],
): BookingSummary['segments'] =>
  segments.map((segment) => ({
    direction: segment.direction,
    flight: {
      id: segment.flightId.toString(),
      flightNumber: segment.flightSnapshot.flightNumber,
      airline: {
        id: segment.flightSnapshot.airlineId.toString(),
        name: segment.flightSnapshot.airlineName,
        code: segment.flightSnapshot.airlineCode,
      },
      originAirportId: segment.flightSnapshot.originAirportId,
      destinationAirportId: segment.flightSnapshot.destinationAirportId,
      departure: flightTime(
        segment.flightSnapshot.departureUtc,
        segment.flightSnapshot.originTimeZone,
      ),
      arrival: flightTime(
        segment.flightSnapshot.arrivalUtc,
        segment.flightSnapshot.destinationTimeZone,
      ),
    },
    cabin: { id: segment.cabinId.toString(), cabinClass: segment.cabinClass },
  }));

// FLT-27: one change of a booking's flight. `flight` is the new flight (as the booking will show
// it once applied). amountDueMinor is what is still to pay (the difference, while it waits for
// payment); refundMinor what a lower fare gives back.
export interface FlightChangeView {
  id: string;
  bookingId: string;
  status: FlightChangeStatus;
  direction: TripDirection;
  flight: BookingSummary['segments'][number];
  differenceMinor: number;
  amountDueMinor: number;
  refundMinor: number;
  currency: string;
  holdExpiresAt: Date | null;
  paymentStatus: PaymentStatus | null;
  appliedAt: Date | null;
  createdAt: Date;
}

export const toChangeView = (change: StoredChange): FlightChangeView => ({
  id: change._id.toString(),
  bookingId: change.bookingId.toString(),
  status: change.status,
  direction: change.direction,
  flight: toSegmentViews([change.to])[0],
  differenceMinor: change.differenceMinor,
  amountDueMinor:
    change.status === FlightChangeStatus.PENDING_PAYMENT
      ? change.differenceMinor
      : 0,
  refundMinor: Math.max(0, -change.differenceMinor),
  currency: change.currency,
  holdExpiresAt: change.holdExpiresAt ?? null,
  paymentStatus: change.paymentStatus ?? null,
  appliedAt: change.appliedAt ?? null,
  createdAt: change.createdAt,
});

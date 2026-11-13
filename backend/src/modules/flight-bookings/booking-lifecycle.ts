import { BookingStatus } from '../../common/enums/shared.enums';

/**
 * GEN-11: "Flight bookings and hotel reservations shall follow the lifecycle Pending Payment ->
 * Confirmed -> Completed, with Pending Payment -> Expired (hold timeout) and Confirmed ->
 * Cancelled (user or provider cancellation) as the only other transitions."
 *
 * This table is the single list of allowed transitions. Every status change must be a
 * conditional update on the `from` status, checked with canTransition first.
 *
 * Implemented so far:
 *   PENDING_PAYMENT -> EXPIRED      hold timeout (FlightBookingsService.expireBooking)
 *   CONFIRMED -> COMPLETED          hotels only (HTL-23 HotelBookingsService.completeEndedStays),
 *                                   once the check-out time on the check-out date has passed
 *
 * Placeholders, for whoever implements them:
 *   PENDING_PAYMENT -> CONFIRMED    TODO(FLT-23 / PAY-01): after Stripe confirms the payment,
 *                                   convert held seats to booked, assign the reference.
 *   CONFIRMED -> COMPLETED          TODO(flights completion job): after the trip has taken place.
 *   CONFIRMED -> CANCELLED          TODO(FLT-26 user cancellation / FLT-06 airline cancellation,
 *                                   with PAY-03 refunds).
 */
export const BOOKING_TRANSITIONS: Readonly<
  Record<BookingStatus, readonly BookingStatus[]>
> = {
  [BookingStatus.PENDING_PAYMENT]: [
    BookingStatus.CONFIRMED,
    BookingStatus.EXPIRED,
  ],
  [BookingStatus.CONFIRMED]: [BookingStatus.COMPLETED, BookingStatus.CANCELLED],
  [BookingStatus.COMPLETED]: [],
  [BookingStatus.EXPIRED]: [],
  [BookingStatus.CANCELLED]: [],
};

export const canTransition = (
  from: BookingStatus,
  to: BookingStatus,
): boolean =>
  Object.hasOwn(BOOKING_TRANSITIONS, from) &&
  BOOKING_TRANSITIONS[from].includes(to);

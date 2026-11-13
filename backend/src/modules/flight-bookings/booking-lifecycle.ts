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
 *   PENDING_PAYMENT -> EXPIRED      hold timeout (FLT-22 FlightCheckoutService.expireBooking,
 *                                   HTL-18 HotelCheckoutService.expireBooking)
 *   PENDING_PAYMENT -> CONFIRMED    hotels only (HTL-17 HotelCheckoutService.confirmPaid), after
 *                                   Stripe verified the payment (PAY-01 webhook)
 *
 * Placeholders, for whoever implements them:
 *   PENDING_PAYMENT -> CONFIRMED    TODO(FLT-23): flights; register a BookingPaymentHandler for
 *                                   FLIGHT on PaymentsService, convert held seats to booked and
 *                                   assign the reference (common/booking/booking-reference.ts).
 *   CONFIRMED -> COMPLETED          TODO(completion job): after the trip has taken place.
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

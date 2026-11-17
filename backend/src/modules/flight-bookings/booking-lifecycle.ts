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
 *   PENDING_PAYMENT -> CONFIRMED    after Stripe verified the payment within the hold (PAY-01
 *                                   webhook): FLT-23 FlightCheckoutService.confirm, HTL-17
 *                                   HotelCheckoutService.confirm
 *   CONFIRMED -> CANCELLED          FLT-06 airline cancellation, 100% refund (PAY-03):
 *                                   FlightCheckoutService.settleBookingsOfCancelledFlights
 *                                   (Pending Payment bookings of the flight become EXPIRED);
 *                                   FLT-26 user cancellation, refund per the outbound airline's
 *                                   tiers: FlightCheckoutService.cancelByUser
 *   CONFIRMED -> COMPLETED          after the trip has taken place (COMPLETION_SWEEP_CRON, every
 *                                   15 minutes): FlightCheckoutService.completeFinishedBookings
 *                                   once the last flight has landed; HotelCheckoutService
 *                                   .completeFinishedStays once check-out time has passed in the
 *                                   hotel's zone (then REVIEW_ELIGIBLE, in-app)
 *
 * Placeholders, for whoever implements them:
 *   CONFIRMED -> CANCELLED          TODO(HTL-21 hotel cancellation), with PAY-03 refunds per the
 *                                   tiers.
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

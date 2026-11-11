import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

import { BookingType } from './payments.enums';

/**
 * PAY-01 placeholder. NOT IMPLEMENTED: this is the skeleton for whoever builds payments.
 *
 * PAY-01: "The system shall allow a registered user to pay for a Pending Payment flight booking
 * or hotel reservation within its hold period using Stripe in test mode (Stripe Elements /
 * PaymentIntents), so that card details never reach the backend. The booking is confirmed only
 * after the backend verifies that the PaymentIntent succeeded (via Stripe webhook). On failure an
 * error is shown and the user may retry until the hold expires; when the hold expires the
 * PaymentIntent is cancelled. Only the Stripe payment ID, amount, currency and status are stored."
 *
 * What the booking modules already provide for it:
 * - Flight bookings: FlightBookingsService.pendingAndUnexpired(now) is the filter a payment must
 *   use, so a payment is only accepted for a booking that is PENDING_PAYMENT and whose hold has not
 *   expired, even before the expiry sweep has run.
 * - GEN-11: the allowed transitions are in flight-bookings/booking-lifecycle.ts;
 *   PENDING_PAYMENT -> CONFIRMED is the one payment confirmation will implement (with FLT-23).
 */
@Injectable()
export class PaymentsService {
  // TODO(PAY-01): create (or reuse) a Stripe PaymentIntent for the booking's total and return its
  // client secret. Only for a booking that is PENDING_PAYMENT, owned by the user, and whose hold
  // has not expired.
  startPayment(
    _bookingType: BookingType,
    _bookingId: string,
    _userId: string,
  ): Promise<never> {
    return Promise.reject(
      new HttpException(
        {
          statusCode: HttpStatus.NOT_IMPLEMENTED,
          code: 'NOT_IMPLEMENTED',
          message: 'Payments are not implemented yet (PAY-01)',
        },
        HttpStatus.NOT_IMPLEMENTED,
      ),
    );
  }

  // TODO(PAY-01): "when the hold expires the PaymentIntent is cancelled". Called once a booking
  // has expired (after its transaction committed). Until payments exist there is no
  // PaymentIntent to cancel, so this does nothing.
  async onBookingExpired(
    _bookingType: BookingType,
    _bookingId: string,
  ): Promise<void> {
    // Intentionally empty: placeholder for PAY-01.
  }
}

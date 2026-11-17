import { BookingStatus } from '../enums/shared.enums';

/**
 * ITN-27: what an itinerary needs about a booking linked to one of its days. Both booking
 * modules return this shape, read live, so the itinerary always shows the current status and
 * refund.
 */
export interface LinkableBooking {
  id: string;
  status: BookingStatus;
  bookingReference: string | null;
  // The day it belongs on, YYYY-MM-DD: a flight's outbound departure in its origin airport's
  // local time (GEN-06), a hotel's check-in date.
  date: string;
  // A flight's numbers and airports ("MS777 CAI-JED, MS778 JED-CAI"); a hotel's name.
  label: string;
  totalMinor: number;
  // Set once cancelled: the refund owed (FLT-06, FLT-26, HTL-21).
  refundDueMinor: number | null;
  currency: string;
}

// ITN-27: only bookings that were actually paid can be linked.
export const LINKABLE_BOOKING_STATUSES: readonly BookingStatus[] = [
  BookingStatus.CONFIRMED,
  BookingStatus.COMPLETED,
];

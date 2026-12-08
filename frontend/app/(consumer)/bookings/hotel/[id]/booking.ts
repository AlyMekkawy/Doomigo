// C-13 · Pure logic for one hotel booking: the API shapes and how they are worded (HTL-21, HTL-23, PAY-03).
import type { BookingStatus, PaymentStatus } from "@/src/lib/status";

export type RefundStatus = "PENDING" | "REFUNDED" | "FAILED";

export type Review = { id: string; rating: number; text: string | null; isHidden: boolean; createdAt: string; editedAt: string | null };

/** GET /api/hotel-bookings/:id. */
export type HotelBooking = {
  id: string;
  status: BookingStatus;
  bookingReference: string | null;
  confirmedAt: string | null;
  paymentStatus: PaymentStatus | null;
  holdExpiresAt: string | null;
  hotel: { id: string; name: string | null };
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  guestCount: number;
  rooms: {
    roomId: string;
    roomNumber: string;
    roomType: string;
    maxOccupancy: number;
    adults: number;
    childAges: number[];
    pricePerNightMinor: number;
    subtotalMinor: number;
  }[];
  price: { currency: string; totalMinor: number };
  refund: { id: string; amountMinor: number; currency: string; status: RefundStatus; failureReason: string | null } | null;
  review: Review | null;
  cancelledAt: string | null;
  cancelledBy: "USER" | "HOTEL" | "ADMIN" | "SYSTEM" | null;
  cancellationReason: string | null;
  refundDueMinor: number | null;
};

/** GET /api/hotel-bookings/:id/cancellation. */
export type CancellationQuote = {
  cancellable: boolean;
  reason: "NOT_CONFIRMED" | "CHECK_IN_REACHED" | null;
  paidMinor: number;
  currency: string;
  refundMinor: number;
  refundPercent: number;
  flatFeeMinor: number;
  policy: { hotelName: string | null; refundable: boolean; tiers: { daysBeforeCheckIn: number; refundPercent: number; flatFeeMinor: number }[] };
};

export const MAX_REVIEW_LENGTH = 1000;

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "DOUBLE_DELUXE" → "Double deluxe": room types are free text, often written like enums. */
export function roomTypeLabel(roomType: string): string {
  const words = roomType.replace(/_/g, " ").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : "Room";
}

export function guestsLabel(adults: number, childAges: number[]): string {
  return childAges.length ? `${plural(adults, "adult")}, ${plural(childAges.length, "child", "children")}` : plural(adults, "adult");
}

export const REFUND_LABEL: Record<RefundStatus, string> = {
  PENDING: "Refund on its way",
  REFUNDED: "Refunded",
  FAILED: "Refund failed",
};

export const CANCELLED_BY_LABEL = { USER: "You cancelled this booking", HOTEL: "The hotel cancelled this booking", ADMIN: "Doomigo cancelled this booking", SYSTEM: "This booking was cancelled automatically" } as const;

export const BLOCK_LABEL = {
  NOT_CONFIRMED: "Only a confirmed booking can be cancelled.",
  CHECK_IN_REACHED: "Check-in day has come, so this booking can no longer be cancelled.",
} as const;

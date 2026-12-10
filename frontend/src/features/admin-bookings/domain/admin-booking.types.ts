/** ACC-17 · Admin read-only view of every booking. Mirrors backend enums. */
export type AdminBookingType = "FLIGHT" | "HOTEL";
export type BookingStatus = "PENDING_PAYMENT" | "CONFIRMED" | "EXPIRED" | "CANCELLED" | "COMPLETED";
export type PaymentStatus = "PENDING" | "PROCESSING" | "SUCCEEDED" | "FAILED" | "CANCELED" | "EXPIRED";
export type RefundStatus = "PENDING" | "REFUNDED" | "FAILED";
export type TripDirection = "OUTBOUND" | "RETURN";
export type PassengerType = "ADULT" | "CHILD" | "INFANT";
export type CabinClass = "ECONOMY" | "PREMIUM_ECONOMY" | "BUSINESS" | "FIRST";
export type CancelledBy = "USER" | "AIRLINE" | "HOTEL" | "ADMIN" | "SYSTEM";

export type AdminBookingRow = {
  id: string;
  type: AdminBookingType;
  /** Null until the booking is confirmed. */
  reference: string | null;
  user: { id: string; name: string; email: string } | null;
  providers: Array<{ id: string; name: string }>;
  /** Flight: ISO instants. Hotel: check-in / check-out dates. */
  travelStart: string;
  travelEnd: string;
  /** Flight only: wall-clock "YYYY-MM-DDTHH:mm" at each airport (GEN-06). */
  travelStartLocal: string | null;
  travelEndLocal: string | null;
  amount: { totalMinor: number; currency: string };
  status: BookingStatus;
  bookedAt: string;
};

export type AdminBookingsPage = { items: AdminBookingRow[]; page: number; limit: number; total: number };

export type ListAdminBookingsQuery = {
  page: number;
  limit: number;
  type?: AdminBookingType;
  status?: BookingStatus;
  /** Booked on or after / before these UTC days, YYYY-MM-DD. */
  from?: string;
  to?: string;
};

export type Refund = { amountMinor: number; currency: string; status: RefundStatus };

/** Shared by both detail views. */
export type BookingCommon = {
  status: BookingStatus;
  reference: string | null;
  confirmedAt: string | null;
  paymentStatus: PaymentStatus | null;
  cancelledAt: string | null;
  cancelledBy: CancelledBy | null;
  cancellationReason: string | null;
  refundDueMinor: number | null;
  refund: Refund | null;
  price: { currency: string; totalMinor: number };
};

export type FlightBookingDetail = BookingCommon & {
  type: "FLIGHT";
  segments: Array<{
    direction: TripDirection;
    flightNumber: string;
    airline: string;
    origin: string;
    destination: string;
    departureLocal: string;
    arrivalLocal: string;
    cabinClass: CabinClass | null;
  }>;
  passengers: Array<{ fullName: string; passengerType: PassengerType }>;
  priceLines: Array<{ label: string; quantity: number; totalMinor: number }>;
};

export type HotelBookingDetail = BookingCommon & {
  type: "HOTEL";
  hotelName: string;
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  guestCount: number;
  rooms: Array<{ roomNumber: string; roomType: string; adults: number; children: number; subtotalMinor: number | null }>;
};

export type BookingDetail = FlightBookingDetail | HotelBookingDetail;

import { priceLineLabel } from "../domain/admin-booking.rules.ts";
import type {
  AdminBookingRow,
  AdminBookingsPage,
  BookingCommon,
  FlightBookingDetail,
  HotelBookingDetail,
} from "../domain/admin-booking.types.ts";

/** AdminBookingListItem (administration.service.ts). Dates arrive as ISO strings. */
export type AdminBookingItemDto = {
  id: string;
  type: AdminBookingRow["type"];
  reference?: string | null;
  user?: { id: string; name: string; email: string } | null;
  providers?: Array<{ id: string; name: string }>;
  travelStart: string;
  travelEnd: string;
  travelStartLocal?: string;
  travelEndLocal?: string;
  amount: { totalMinor: number; currency: string };
  status: AdminBookingRow["status"];
  bookedAt: string;
};

export type PaginatedAdminBookingsDto = { items: AdminBookingItemDto[]; page: number; limit: number; total: number };

export function mapAdminBookingDto(dto: AdminBookingItemDto): AdminBookingRow {
  return {
    id: dto.id,
    type: dto.type,
    reference: dto.reference ?? null,
    user: dto.user ?? null,
    providers: Array.isArray(dto.providers) ? dto.providers : [],
    travelStart: dto.travelStart,
    travelEnd: dto.travelEnd,
    travelStartLocal: dto.travelStartLocal ?? null,
    travelEndLocal: dto.travelEndLocal ?? null,
    amount: dto.amount,
    status: dto.status,
    bookedAt: dto.bookedAt,
  };
}

export function mapAdminBookingsPageDto(dto: PaginatedAdminBookingsDto): AdminBookingsPage {
  return {
    items: Array.isArray(dto.items) ? dto.items.map(mapAdminBookingDto) : [],
    page: dto.page,
    limit: dto.limit,
    total: dto.total,
  };
}

/** The fields both GET /flight-bookings/:id and GET /hotel-bookings/:id share. */
type CommonDto = {
  status: BookingCommon["status"];
  bookingReference?: string | null;
  confirmedAt?: string | null;
  paymentStatus?: BookingCommon["paymentStatus"];
  cancelledAt?: string | null;
  cancelledBy?: BookingCommon["cancelledBy"];
  cancellationReason?: string | null;
  refundDueMinor?: number | null;
  refund?: { amountMinor: number; currency: string; status: "PENDING" | "REFUNDED" | "FAILED" } | null;
  price: { currency: string; totalMinor: number; lines?: Array<{ kind: string; direction?: string; passengerType?: string; quantity: number; totalMinor: number }> };
};

function mapCommon(dto: CommonDto): BookingCommon {
  return {
    status: dto.status,
    reference: dto.bookingReference ?? null,
    confirmedAt: dto.confirmedAt ?? null,
    paymentStatus: dto.paymentStatus ?? null,
    cancelledAt: dto.cancelledAt ?? null,
    cancelledBy: dto.cancelledBy ?? null,
    cancellationReason: dto.cancellationReason ?? null,
    refundDueMinor: dto.refundDueMinor ?? null,
    refund: dto.refund ? { amountMinor: dto.refund.amountMinor, currency: dto.refund.currency, status: dto.refund.status } : null,
    price: { currency: dto.price.currency, totalMinor: dto.price.totalMinor },
  };
}

export type FlightBookingDto = CommonDto & {
  segments?: Array<{
    direction: FlightBookingDetail["segments"][number]["direction"];
    flight: {
      flightNumber: string;
      airline?: { name: string; code?: string } | null;
      originAirportId: string;
      destinationAirportId: string;
      departure: { local: string };
      arrival: { local: string };
    };
    cabin?: { cabinClass?: FlightBookingDetail["segments"][number]["cabinClass"] } | null;
  }>;
  /** Passport and ID numbers also arrive here; they are deliberately not mapped (not shown to admins). */
  passengers?: Array<{ fullName: string; passengerType: FlightBookingDetail["passengers"][number]["passengerType"] }>;
};

export function mapFlightBookingDto(dto: FlightBookingDto): FlightBookingDetail {
  return {
    ...mapCommon(dto),
    type: "FLIGHT",
    segments: (dto.segments ?? []).map((s) => ({
      direction: s.direction,
      flightNumber: s.flight.flightNumber,
      airline: s.flight.airline?.name ?? "",
      origin: s.flight.originAirportId,
      destination: s.flight.destinationAirportId,
      departureLocal: s.flight.departure.local,
      arrivalLocal: s.flight.arrival.local,
      cabinClass: s.cabin?.cabinClass ?? null,
    })),
    passengers: (dto.passengers ?? []).map((p) => ({ fullName: p.fullName, passengerType: p.passengerType })),
    priceLines: (dto.price.lines ?? []).map((l) => ({ label: priceLineLabel(l), quantity: l.quantity, totalMinor: l.totalMinor })),
  };
}

export type HotelBookingDto = CommonDto & {
  hotel?: { id: string; name: string } | null;
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  guestCount: number;
  rooms?: Array<{ roomNumber: string; roomType: string; adults: number; childAges?: number[]; subtotalMinor?: number }>;
};

export function mapHotelBookingDto(dto: HotelBookingDto): HotelBookingDetail {
  return {
    ...mapCommon(dto),
    type: "HOTEL",
    hotelName: dto.hotel?.name ?? "",
    checkInDate: dto.checkInDate,
    checkOutDate: dto.checkOutDate,
    nightCount: dto.nightCount,
    guestCount: dto.guestCount,
    rooms: (dto.rooms ?? []).map((r) => ({
      roomNumber: r.roomNumber,
      roomType: r.roomType,
      adults: r.adults,
      children: r.childAges?.length ?? 0,
      subtotalMinor: r.subtotalMinor ?? null,
    })),
  };
}

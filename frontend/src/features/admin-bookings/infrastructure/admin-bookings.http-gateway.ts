import type { ApiInit } from "../../../lib/api.ts";
import type { AdminBookingsPort } from "../application/admin-bookings.port.ts";
import {
  mapAdminBookingsPageDto,
  mapFlightBookingDto,
  mapHotelBookingDto,
  type FlightBookingDto,
  type HotelBookingDto,
  type PaginatedAdminBookingsDto,
} from "./admin-bookings.mapper.ts";

export type HttpRequest = <T = void>(path: string, init?: ApiInit) => Promise<T>;

/** HTTP adapter over GET /api/admin/bookings and the two booking detail routes (ACC-17). */
export function createAdminBookingsHttpGateway(request: HttpRequest): AdminBookingsPort {
  return {
    async listBookings(query) {
      const dto = await request<PaginatedAdminBookingsDto>("/admin/bookings", {
        query: { type: query.type, status: query.status, from: query.from, to: query.to, page: query.page, limit: query.limit },
      });
      return mapAdminBookingsPageDto(dto);
    },
    async getFlightBooking(id) {
      return mapFlightBookingDto(await request<FlightBookingDto>(`/flight-bookings/${encodeURIComponent(id)}`));
    },
    async getHotelBooking(id) {
      return mapHotelBookingDto(await request<HotelBookingDto>(`/hotel-bookings/${encodeURIComponent(id)}`));
    },
  };
}

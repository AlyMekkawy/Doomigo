import type {
  AdminBookingsPage,
  FlightBookingDetail,
  HotelBookingDetail,
  ListAdminBookingsQuery,
} from "../domain/admin-booking.types.ts";

/** ACC-17 · Read-only access to every booking for admins. */
export interface AdminBookingsPort {
  listBookings(query: ListAdminBookingsQuery): Promise<AdminBookingsPage>;
  getFlightBooking(id: string): Promise<FlightBookingDetail>;
  getHotelBooking(id: string): Promise<HotelBookingDetail>;
}

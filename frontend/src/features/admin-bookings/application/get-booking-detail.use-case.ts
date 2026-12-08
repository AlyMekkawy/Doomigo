import type { AdminBookingRow, BookingDetail } from "../domain/admin-booking.types.ts";
import type { AdminBookingsPort } from "./admin-bookings.port.ts";

/** A row's full booking, from the flight or the hotel endpoint by its type. */
export function createGetBookingDetailUseCase(port: Pick<AdminBookingsPort, "getFlightBooking" | "getHotelBooking">) {
  return function getBookingDetail(row: Pick<AdminBookingRow, "id" | "type">): Promise<BookingDetail> {
    return row.type === "FLIGHT" ? port.getFlightBooking(row.id) : port.getHotelBooking(row.id);
  };
}

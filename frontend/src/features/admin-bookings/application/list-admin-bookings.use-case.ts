import { BOOKINGS_PAGE_SIZE } from "../domain/admin-booking.rules.ts";
import type { AdminBookingsPage, ListAdminBookingsQuery } from "../domain/admin-booking.types.ts";
import type { AdminBookingsPort } from "./admin-bookings.port.ts";

/** One page of bookings, newest first, 10 per page (GEN-05). */
export function createListAdminBookingsUseCase(port: Pick<AdminBookingsPort, "listBookings">) {
  return function listAdminBookings(query: ListAdminBookingsQuery): Promise<AdminBookingsPage> {
    return port.listBookings({ ...query, limit: BOOKINGS_PAGE_SIZE });
  };
}

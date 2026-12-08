import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FlightBookingDetail, HotelBookingDetail } from "../domain/admin-booking.types.ts";
import { createGetBookingDetailUseCase } from "./get-booking-detail.use-case.ts";
import { createListAdminBookingsUseCase } from "./list-admin-bookings.use-case.ts";

describe("admin bookings use cases", () => {
  it("list always asks for 10 per page", async () => {
    let seen: unknown;
    const list = createListAdminBookingsUseCase({
      async listBookings(query) {
        seen = query;
        return { items: [], page: query.page, limit: query.limit, total: 0 };
      },
    });
    await list({ page: 4, limit: 100, status: "CONFIRMED" });
    assert.deepEqual(seen, { page: 4, limit: 10, status: "CONFIRMED" });
  });

  it("detail uses the endpoint that matches the booking type", async () => {
    const calls: string[] = [];
    const get = createGetBookingDetailUseCase({
      async getFlightBooking(id) {
        calls.push(`flight:${id}`);
        return { type: "FLIGHT" } as FlightBookingDetail;
      },
      async getHotelBooking(id) {
        calls.push(`hotel:${id}`);
        return { type: "HOTEL" } as HotelBookingDetail;
      },
    });
    await get({ id: "f1", type: "FLIGHT" });
    await get({ id: "h1", type: "HOTEL" });
    assert.deepEqual(calls, ["flight:f1", "hotel:h1"]);
  });
});

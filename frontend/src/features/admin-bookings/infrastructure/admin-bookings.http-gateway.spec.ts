import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ApiInit } from "../../../lib/api.ts";
import { createAdminBookingsHttpGateway } from "./admin-bookings.http-gateway.ts";

describe("createAdminBookingsHttpGateway", () => {
  it("lists with filters and fills missing nullable fields", async () => {
    let path = "";
    let init: ApiInit | undefined;
    const gateway = createAdminBookingsHttpGateway(async (p, i) => {
      path = p;
      init = i;
      return {
        items: [{ id: "b1", type: "HOTEL", travelStart: "2026-03-12", travelEnd: "2026-03-15", amount: { totalMinor: 425000, currency: "EGP" }, status: "PENDING_PAYMENT", bookedAt: "2026-12-05T10:00:00.000Z" }],
        page: 1,
        limit: 10,
        total: 1,
      } as never;
    });
    const page = await gateway.listBookings({ page: 1, limit: 10, type: "HOTEL", from: "2026-12-01" });
    assert.equal(path, "/admin/bookings");
    assert.deepEqual(init?.query, { type: "HOTEL", status: undefined, from: "2026-12-01", to: undefined, page: 1, limit: 10 });
    const row = page.items[0];
    assert.equal(row.reference, null);
    assert.equal(row.user, null);
    assert.deepEqual(row.providers, []);
    assert.equal(row.travelStartLocal, null);
  });

  it("maps a flight booking without passport or ID numbers", async () => {
    const gateway = createAdminBookingsHttpGateway(async (p) => {
      assert.equal(p, "/flight-bookings/f1");
      return {
        status: "CONFIRMED",
        bookingReference: "DG7K2P",
        paymentStatus: "SUCCEEDED",
        price: { currency: "EGP", totalMinor: 900000, lines: [{ kind: "FARE", direction: "OUTBOUND", passengerType: "ADULT", unitMinor: 450000, quantity: 2, totalMinor: 900000 }] },
        segments: [{ direction: "OUTBOUND", flight: { flightNumber: "DG302", airline: { name: "Doomigo Air", code: "DG" }, originAirportId: "CAI", destinationAirportId: "DXB", departure: { local: "2026-03-12T07:30" }, arrival: { local: "2026-03-12T11:45" } }, cabin: { cabinClass: "ECONOMY" } }],
        passengers: [{ fullName: "Mona Adel", passengerType: "ADULT", dateOfBirth: "1990-01-01", documentNumber: "A1234567" }],
      } as never;
    });
    const detail = await gateway.getFlightBooking("f1");
    assert.equal(detail.reference, "DG7K2P");
    assert.equal(detail.segments[0].origin, "CAI");
    assert.deepEqual(detail.passengers, [{ fullName: "Mona Adel", passengerType: "ADULT" }]);
    assert.equal(JSON.stringify(detail).includes("A1234567"), false);
    assert.equal(detail.priceLines[0].label, "Fare · Outbound · Adult");
    assert.equal(detail.refund, null);
  });

  it("maps a hotel booking and counts children", async () => {
    const gateway = createAdminBookingsHttpGateway(async (p) => {
      assert.equal(p, "/hotel-bookings/h1");
      return {
        status: "CANCELLED",
        hotel: { id: "x", name: "Nile View Test Hotel" },
        checkInDate: "2026-03-12",
        checkOutDate: "2026-03-15",
        nightCount: 3,
        guestCount: 3,
        rooms: [{ roomNumber: "101", roomType: "Double", adults: 2, childAges: [6], subtotalMinor: 300000 }],
        price: { currency: "EGP", totalMinor: 300000 },
        cancelledBy: "HOTEL",
        refund: { id: "r", amountMinor: 300000, currency: "EGP", status: "REFUNDED" },
      } as never;
    });
    const detail = await gateway.getHotelBooking("h1");
    assert.equal(detail.hotelName, "Nile View Test Hotel");
    assert.equal(detail.rooms[0].children, 1);
    assert.equal(detail.cancelledBy, "HOTEL");
    assert.deepEqual(detail.refund, { amountMinor: 300000, currency: "EGP", status: "REFUNDED" });
  });
});

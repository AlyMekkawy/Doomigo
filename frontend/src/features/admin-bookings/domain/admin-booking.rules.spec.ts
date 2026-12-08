import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildAdminBookingsHref,
  hasBookingFilters,
  isCalendarDate,
  lastBookingsPage,
  normalizeAdminBookingsQuery,
  priceLineLabel,
  providerNames,
  travelDates,
  validateDateFilter,
} from "./admin-booking.rules.ts";

describe("normalizeAdminBookingsQuery", () => {
  it("defaults to every booking, page 1, 10 per page", () => {
    assert.deepEqual(normalizeAdminBookingsQuery({}), { page: 1, limit: 10, type: undefined, status: undefined, from: undefined, to: undefined });
  });

  it("reads known values in any case", () => {
    assert.deepEqual(normalizeAdminBookingsQuery({ type: "hotel", status: "pending_payment", from: "2026-11-01", to: "2026-11-30", page: "3" }), {
      page: 3,
      limit: 10,
      type: "HOTEL",
      status: "PENDING_PAYMENT",
      from: "2026-11-01",
      to: "2026-11-30",
    });
  });

  it("drops impossible dates, an end before the start, and caps the page at the backend window", () => {
    const q = normalizeAdminBookingsQuery({ from: "2026-02-30", to: "2026-01-01", type: "train", page: "5000" });
    assert.equal(q.from, undefined);
    assert.equal(q.type, undefined);
    assert.equal(q.page, 1000);
    assert.equal(normalizeAdminBookingsQuery({ from: "2026-05-10", to: "2026-05-01" }).to, undefined);
  });
});

describe("buildAdminBookingsHref", () => {
  it("leaves defaults out and round-trips", () => {
    assert.equal(buildAdminBookingsHref({ page: 1, limit: 10 }), "/manage/bookings");
    const query = { page: 2, limit: 10, type: "FLIGHT" as const, status: "CONFIRMED" as const, from: "2026-11-01", to: "2026-11-30" };
    const params = Object.fromEntries(new URL(buildAdminBookingsHref(query), "http://x").searchParams);
    assert.deepEqual(normalizeAdminBookingsQuery(params), query);
  });
});

describe("dates", () => {
  it("isCalendarDate rejects impossible days", () => {
    assert.equal(isCalendarDate("2028-02-29"), true);
    assert.equal(isCalendarDate("2026-02-29"), false);
    assert.equal(isCalendarDate("2026-1-01"), false);
  });

  it("validateDateFilter allows open ranges and refuses an end before the start", () => {
    assert.deepEqual(validateDateFilter({ start: "2026-11-01", end: "" }), {});
    assert.ok(validateDateFilter({ start: "2026-11-10", end: "2026-11-01" }).end);
  });

  it("travelDates shows flights in airport local time and hotels as a range", () => {
    const flight = {
      type: "FLIGHT" as const,
      travelStart: "2026-03-12T05:30:00.000Z",
      travelEnd: "2026-03-12T09:45:00.000Z",
      travelStartLocal: "2026-03-12T07:30",
      travelEndLocal: "2026-03-12T11:45",
    };
    assert.equal(travelDates(flight), "Thu 12 Mar 2026 · 07:30 → 11:45");
    assert.equal(
      travelDates({ ...flight, travelEndLocal: "2026-03-13T01:10" }),
      "Thu 12 Mar 2026 · 07:30 → Fri 13 Mar 2026 · 01:10",
    );
    const hotel = { type: "HOTEL" as const, travelStart: "2026-03-12", travelEnd: "2026-03-15", travelStartLocal: null, travelEndLocal: null };
    assert.match(travelDates(hotel), /12.*15 Mar 2026/);
  });

  it("lastBookingsPage stays within 1..1000", () => {
    assert.equal(lastBookingsPage(0, 10), 1);
    assert.equal(lastBookingsPage(25, 10), 3);
    assert.equal(lastBookingsPage(50_000, 10), 1000);
  });
});

describe("labels", () => {
  it("hasBookingFilters ignores the type tab", () => {
    assert.equal(hasBookingFilters({ page: 1, limit: 10, type: "HOTEL" }), false);
    assert.equal(hasBookingFilters({ page: 1, limit: 10, type: "HOTEL", status: "CONFIRMED" }), true);
  });

  it("providerNames joins unique names", () => {
    assert.equal(providerNames({ providers: [{ id: "1", name: "Doomigo Air" }, { id: "1", name: "Doomigo Air" }] }), "Doomigo Air");
    assert.equal(providerNames({ providers: [] }), "—");
  });

  it("priceLineLabel never shows raw enums", () => {
    assert.equal(priceLineLabel({ kind: "FARE", direction: "OUTBOUND", passengerType: "CHILD" }), "Fare · Outbound · Child");
    assert.equal(priceLineLabel({ kind: "EXTRA_BAG", direction: "RETURN" }), "Extra bags · Return");
  });
});

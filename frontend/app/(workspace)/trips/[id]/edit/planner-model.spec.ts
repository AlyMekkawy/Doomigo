import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  amountMinor,
  decimalAmount,
  hotelHref,
  movedDays,
  transportBoundary,
  transportDefaults,
  editorTitle,
  dayDescription,
  type Activity,
  type BudgetEntry,
  type Transport,
  type Day,
  type Trip,
} from "./planner-model.ts";

describe("itinerary planner", () => {
  it("names creation and editing by the entity, preserving its day context", () => {
    const day = { id: "day1", dayNumber: 2 } as Day;
    assert.equal(editorTitle({ kind: "activity", day }), "Add activity · Day 2");
    assert.equal(editorTitle({ kind: "budget", day }), "Add expense · Day 2");
    assert.equal(
      editorTitle({ kind: "activity", day, activity: { id: "a1" } as Activity }),
      "Edit activity · Day 2",
    );
    assert.equal(
      editorTitle({ kind: "budget", day, budget: { id: "b1" } as BudgetEntry }),
      "Edit expense · Day 2",
    );
    assert.equal(editorTitle({ kind: "day" }), "Add day");
    assert.equal(editorTitle({ kind: "day", day }), "Edit day · Day 2");
    assert.equal(editorTitle({ kind: "booking" }), "Link existing booking");
  });
  it("defaults transport to the next city group rather than the second day", () => {
    const trip = {
      days: [
        { id: "d1", dayNumber: 1 },
        { id: "d2", dayNumber: 2 },
        { id: "d3", dayNumber: 3 },
      ],
      cityGroups: [
        { cityId: "cairo", fromDay: 1 },
        { cityId: "alex", fromDay: 3 },
      ],
    } as Trip;
    assert.deepEqual(transportDefaults(trip), { fromCityId: "cairo", toCityId: "alex", dayId: "d3" });
    assert.deepEqual(transportDefaults({ ...trip, cityGroups: trip.cityGroups.slice(0, 1) }), {
      fromCityId: "cairo",
      toCityId: "",
      dayId: "d1",
    });
    assert.deepEqual(transportDefaults({ days: [], cityGroups: [] }), {
      fromCityId: "",
      toCityId: "",
      dayId: "",
    });
  });
  it("gives outline days a short existing description", () => {
    const day = { notes: "  Old town\n  and coffee ", activities: [{ title: "Museum" }] } as Day;
    assert.equal(dayDescription(day), "Old town and coffee");
    assert.equal(dayDescription({ ...day, notes: null }), "Museum");
    assert.equal(dayDescription({ ...day, notes: null, activities: [] }), "Room for your plans");
    assert.ok(dayDescription({ ...day, notes: "x".repeat(2000) }).length <= 80);
  });
  it("places journeys at one matching city boundary and keeps legacy or unmatched entries separate", () => {
    const trip = {
      days: [
        { id: "a", dayNumber: 1 },
        { id: "b", dayNumber: 2 },
        { id: "c", dayNumber: 3 },
        { id: "d", dayNumber: 4 },
      ],
      cityGroups: [
        { cityId: "cairo", fromDay: 1, toDay: 1 },
        { cityId: "alex", fromDay: 2, toDay: 2 },
        { cityId: "cairo", fromDay: 3, toDay: 3 },
        { cityId: "alex", fromDay: 4, toDay: 4 },
      ],
    } as Trip;
    const cost = { fromCityId: "cairo", toCityId: "alex", dayId: "d" } as Transport;
    assert.equal(transportBoundary(trip, cost), 3);
    assert.equal(transportBoundary(trip, { ...cost, dayId: "a" }), 1);
    assert.equal(transportBoundary(trip, { ...cost, dayId: null }), null);
    assert.equal(transportBoundary(trip, { ...cost, dayId: "missing" }), null);
    assert.equal(transportBoundary(trip, { ...cost, toCityId: "cairo" }), null);
  });
  it("preserves exact currency precision and rejects invalid or oversized amounts", () => {
    assert.equal(amountMinor("0", "EGP"), 0);
    assert.equal(amountMinor("12.05", "EGP"), 1205);
    assert.equal(amountMinor("123", "JPY"), 123);
    assert.equal(amountMinor("1.005", "BHD"), 1005);
    assert.equal(decimalAmount({ amountMinor: 1005, currency: "BHD" }), "1.005");
    for (const input of ["-1", "1.001", "1e4", "", "Infinity", "10000000001"])
      assert.throws(() => amountMinor(input, "EGP"));
    assert.throws(() => amountMinor("1.5", "JPY"));
  });
  it("moves every day exactly once without changing the source array", () => {
    const days = [{ id: "a" }, { id: "b" }, { id: "c" }] as Day[];
    assert.deepEqual(movedDays(days, "a", "c"), ["b", "c", "a"]);
    assert.deepEqual(movedDays(days, "c", "a"), ["c", "a", "b"]);
    assert.deepEqual(movedDays(days, "missing", "a"), ["a", "b", "c"]);
    assert.deepEqual(
      days.map((day) => day.id),
      ["a", "b", "c"],
    );
  });
  it("prefills hotel check-out as the day after the city group's last day", () => {
    const href = hotelHref({ id: "trip1", startDate: "2099-12-30" } as Trip, {
      cityId: "cairo",
      fromDay: 2,
      toDay: 3,
      dayCount: 2,
      budgetSubtotals: [],
    });
    const params = new URL(href, "https://example.invalid").searchParams;
    assert.equal(params.get("checkInDate"), "2099-12-31");
    assert.equal(params.get("checkOutDate"), "2100-01-02");
    assert.equal(params.get("cityId"), "cairo");
    assert.equal(params.get("tripId"), "trip1");
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_FLIGHTS_LIMIT,
  DEFAULT_FLIGHTS_PAGE,
  MAX_FLIGHTS_LIMIT,
  extractFlightSearchParam,
  formatAirportTimeLabel,
  formatFlightRoute,
  isFlightEditable,
  matchesFlightNumber,
  normalizeAirlineFlightsQuery,
  normalizeFlightNumberQuery,
  summarizeCabinSeats,
} from "./flight.rules.ts";
import type { CabinInventory } from "./flight.types.ts";

describe("normalizeAirlineFlightsQuery", () => {
  it("uses defaults when search params are empty: the Scheduled view", () => {
    assert.deepEqual(normalizeAirlineFlightsQuery({}), {
      status: "SCHEDULED",
      page: DEFAULT_FLIGHTS_PAGE,
      limit: DEFAULT_FLIGHTS_LIMIT,
    });
  });

  it("reads status=ALL as no status filter", () => {
    assert.equal(normalizeAirlineFlightsQuery({ status: "all" }).status, undefined);
  });

  it("normalizes valid lowercase status and positive page/limit", () => {
    assert.deepEqual(
      normalizeAirlineFlightsQuery({ status: "scheduled", page: "3", limit: "25" }),
      { status: "SCHEDULED", page: 3, limit: 25 },
    );
  });

  it("ignores invalid status, non-positive page, and clamps limit", () => {
    assert.deepEqual(
      normalizeAirlineFlightsQuery({ status: ["UNKNOWN"], page: "-2", limit: "500" }),
      { status: "SCHEDULED", page: DEFAULT_FLIGHTS_PAGE, limit: MAX_FLIGHTS_LIMIT },
    );
  });
});

describe("summarizeCabinSeats", () => {
  const sampleCabins: CabinInventory[] = [
    {
      id: "c2",
      cabinClass: "BUSINESS",
      capacity: 20,
      seatsAvailable: 12,
      priceMinor: 90000,
      currency: "EGP",
      freeBagCount: 2,
      maxWeightKgPerBag: 32,
    },
    {
      id: "c1",
      cabinClass: "ECONOMY",
      capacity: 150,
      seatsAvailable: 95,
      priceMinor: 30000,
      currency: "EGP",
      freeBagCount: 1,
      maxWeightKgPerBag: 23,
    },
  ];

  it("orders cabins canonically and computes totals", () => {
    const summary = summarizeCabinSeats(sampleCabins);
    assert.equal(summary.totalAvailable, 107);
    assert.equal(summary.totalCapacity, 170);
    assert.deepEqual(
      summary.byCabin.map((c) => c.cabinClass),
      ["ECONOMY", "BUSINESS"],
    );
    assert.equal(summary.byCabin[0].shortLabel, "Econ");
  });

  it("returns zeroes for empty cabin lists", () => {
    assert.deepEqual(summarizeCabinSeats([]), {
      totalAvailable: 0,
      totalCapacity: 0,
      byCabin: [],
    });
  });
});

describe("flight display and search helpers", () => {
  it("formats flight route and airport timezone label", () => {
    assert.equal(
      formatFlightRoute({ originAirportId: "CAI", destinationAirportId: "LHR" }),
      "CAI → LHR",
    );
    assert.equal(
      formatAirportTimeLabel("Africa/Cairo", "+02:00"),
      "Africa/Cairo (UTC+02:00)",
    );
  });

  it("allows editing only for SCHEDULED flights", () => {
    assert.equal(isFlightEditable("SCHEDULED"), true);
    assert.equal(isFlightEditable("DEPARTED"), false);
    assert.equal(isFlightEditable("CANCELLED"), false);
  });

  it("normalizes and matches flight numbers case-insensitively", () => {
    assert.equal(normalizeFlightNumberQuery(" dg302 "), "DG302");
    assert.equal(extractFlightSearchParam({ q: [" dg302 "] }), "DG302");
    assert.equal(extractFlightSearchParam({ q: "   " }), undefined);
    assert.equal(matchesFlightNumber({ flightNumber: "DG302" }, "dg302"), true);
    assert.equal(matchesFlightNumber({ flightNumber: "DG302" }, "302"), true);
    assert.equal(matchesFlightNumber({ flightNumber: "MS777" }, "DG302"), false);
  });
});

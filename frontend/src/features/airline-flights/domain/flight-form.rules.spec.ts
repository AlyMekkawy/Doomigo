import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  nextAvailableCabinClass,
  parsePriceToMinor,
  validateCabinDrafts,
  validateFlightFormDraft,
  type CabinFormDraft,
  type FlightFormDraft,
} from "./flight-form.rules.ts";
import { resolveLocalDateTimeUtcMs } from "./flight-time.ts";

const NOW_MS = Date.parse("2026-11-01T10:00:00.000Z");

const baseFlightDraft: FlightFormDraft = {
  flightNumber: "ms777",
  originAirportId: "cai",
  destinationAirportId: "lhr",
  departureLocal: "2026-11-20T10:00",
  arrivalLocal: "2026-11-20T13:30",
  originTimeZone: "Africa/Cairo",
  destinationTimeZone: "Europe/London",
};

const economyCabin: CabinFormDraft = {
  key: "row-1",
  cabinClass: "ECONOMY",
  capacity: "180",
  price: "250.50",
  freeBagCount: "1",
  maxWeightKgPerBag: "23",
};

describe("resolveLocalDateTimeUtcMs", () => {
  it("converts airport-local wall-clock time to UTC milliseconds", () => {
    const res = resolveLocalDateTimeUtcMs("2026-11-20T10:00", "Africa/Cairo");
    assert.deepEqual(res, { ok: true, utcMs: Date.parse("2026-11-20T08:00:00.000Z") });
  });

  it("rejects impossible dates and DST-skipped local hours", () => {
    assert.deepEqual(resolveLocalDateTimeUtcMs("2026-02-30T10:00", "UTC"), {
      ok: false,
      reason: "CALENDAR",
    });
    assert.deepEqual(resolveLocalDateTimeUtcMs("2026-03-08T02:30", "America/New_York"), {
      ok: false,
      reason: "SKIPPED_DST",
    });
  });
});

describe("validateFlightFormDraft", () => {
  it("normalizes valid flight number and IATA codes", () => {
    const res = validateFlightFormDraft(baseFlightDraft, { nowMs: NOW_MS });
    assert.deepEqual(res.errors, {});
    assert.deepEqual(res.value, {
      flightNumber: "MS777",
      originAirportId: "CAI",
      destinationAirportId: "LHR",
      departureLocal: "2026-11-20T10:00",
      arrivalLocal: "2026-11-20T13:30",
    });
  });

  it("rejects identical airports and past departures", () => {
    const res = validateFlightFormDraft(
      {
        ...baseFlightDraft,
        destinationAirportId: "CAI",
        departureLocal: "2026-10-15T09:00",
      },
      { nowMs: NOW_MS },
    );
    assert.ok(res.errors.destinationAirportId);
    assert.ok(res.errors.departureLocal);
  });

  it("compares arrival against departure in UTC across different time zones", () => {
    // 10:00 in Cairo (+02:00) is 08:00 UTC; 08:30 in New York (-05:00) is 13:30 UTC (valid).
    const validCrossZone = validateFlightFormDraft(
      {
        ...baseFlightDraft,
        destinationAirportId: "JFK",
        destinationTimeZone: "America/New_York",
        arrivalLocal: "2026-11-20T08:30",
      },
      { nowMs: NOW_MS },
    );
    assert.deepEqual(validCrossZone.errors, {});

    // 10:00 in London (+00:00) is 10:00 UTC, while 11:00 in Dubai (+04:00) is 07:00 UTC (invalid!).
    const invalidCrossZone = validateFlightFormDraft(
      {
        ...baseFlightDraft,
        originAirportId: "LHR",
        originTimeZone: "Europe/London",
        destinationAirportId: "DXB",
        destinationTimeZone: "Asia/Dubai",
        departureLocal: "2026-11-20T10:00",
        arrivalLocal: "2026-11-20T11:00",
      },
      { nowMs: NOW_MS },
    );
    assert.ok(invalidCrossZone.errors.arrivalLocal);
  });
});

describe("cabin validation and price parsing", () => {
  it("parses major-unit prices cleanly to integer minor units", () => {
    assert.equal(parsePriceToMinor("250"), 25000);
    assert.equal(parsePriceToMinor("250.5"), 25050);
    assert.equal(parsePriceToMinor("0"), null);
    assert.equal(parsePriceToMinor("12.345"), null);
  });

  it("validates cabins, requires at least one, and flags duplicate cabin classes", () => {
    const empty = validateCabinDrafts([]);
    assert.equal(empty.hasErrors, true);
    assert.ok(empty.listError);

    const ok = validateCabinDrafts([economyCabin]);
    assert.equal(ok.hasErrors, false);
    assert.equal(ok.listError, undefined);
    assert.equal(ok.values[0].priceMinor, 25050);

    const dup = validateCabinDrafts([
      economyCabin,
      { ...economyCabin, key: "row-2" },
    ]);
    assert.equal(dup.hasErrors, true);
    assert.ok(dup.byKey["row-2"].cabinClass);
  });

  it("picks the next unused cabin class", () => {
    assert.equal(nextAvailableCabinClass([]), "ECONOMY");
    assert.equal(nextAvailableCabinClass(["ECONOMY", "BUSINESS"]), "PREMIUM_ECONOMY");
    assert.equal(
      nextAvailableCabinClass(["ECONOMY", "PREMIUM_ECONOMY", "BUSINESS", "FIRST"]),
      null,
    );
  });
});

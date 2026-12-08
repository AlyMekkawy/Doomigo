import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  nextAvailableCabinClass,
  parsePriceToMinor,
  priceInputFromMinor,
  seatsTaken,
  validateCabinDrafts,
  validateFlightEdit,
  validateFlightFormDraft,
  type CabinFormDraft,
  type FlightFormDraft,
} from "./flight-form.rules.ts";
import { flightMinutes, resolveLocalDateTimeUtcMs } from "./flight-time.ts";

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

describe("validateFlightEdit (FLT-05)", () => {
  const nowMs = Date.UTC(2027, 0, 1);
  const cabin = {
    id: "cab-1",
    cabinClass: "ECONOMY" as const,
    capacity: 150,
    seatsAvailable: 120,
    priceMinor: 25000,
    currency: "USD",
    freeBagCount: 1,
    maxWeightKgPerBag: 23,
  };
  const flight = {
    id: "flt-1",
    airlineId: "air-1",
    flightNumber: "MS777",
    originAirportId: "CAI",
    destinationAirportId: "LHR",
    departureLocal: "2027-03-10T10:00",
    arrivalLocal: "2027-03-10T13:30",
    originTimeZone: "Africa/Cairo",
    destinationTimeZone: "Europe/London",
    departureUtcOffset: "+02:00",
    arrivalUtcOffset: "+00:00",
    departureLocalDate: "2027-03-10",
    departureUtc: "2027-03-10T08:00:00.000Z",
    arrivalUtc: "2027-03-10T13:30:00.000Z",
    status: "SCHEDULED" as const,
    cabins: [cabin],
    lastScheduleChangeAt: null,
    createdAt: "",
    updatedAt: "",
  };
  const base = {
    originAirport: { iataCode: "CAI", timeZone: "Africa/Cairo" },
    destinationAirport: { iataCode: "LHR", timeZone: "Europe/London" },
    departureLocal: flight.departureLocal,
    arrivalLocal: flight.arrivalLocal,
    cabins: {},
  };

  it("returns an empty patch when nothing changed", () => {
    assert.deepEqual(validateFlightEdit(flight, base, { nowMs }).patch, {});
  });

  it("sends only the changed time", () => {
    const res = validateFlightEdit(flight, { ...base, arrivalLocal: "2027-03-10T14:00" }, { nowMs });
    assert.deepEqual(res.patch, { arrivalLocal: "2027-03-10T14:00" });
  });

  it("rejects an arrival before departure once the schedule changes", () => {
    const res = validateFlightEdit(flight, { ...base, arrivalLocal: "2027-03-10T07:00" }, { nowMs });
    assert.equal(res.patch, undefined);
    assert.ok(res.errors.arrivalLocal);
  });

  it("does not re-check unchanged past times on a fare-only edit", () => {
    const res = validateFlightEdit(
      flight,
      { ...base, cabins: { "cab-1": { capacity: "150", price: "199.5" } } },
      { nowMs: Date.UTC(2028, 0, 1) },
    );
    assert.deepEqual(res.patch, { cabins: [{ cabinId: "cab-1", priceMinor: 19950 }] });
  });

  it("blocks seats below booked plus held (30 here)", () => {
    const res = validateFlightEdit(flight, { ...base, cabins: { "cab-1": { capacity: "29", price: "250" } } }, { nowMs });
    assert.equal(res.patch, undefined);
    assert.match(res.cabinErrors["cab-1"].capacity ?? "", /30 seats are booked or held/);
    const ok = validateFlightEdit(flight, { ...base, cabins: { "cab-1": { capacity: "30", price: "250" } } }, { nowMs });
    assert.deepEqual(ok.patch, { cabins: [{ cabinId: "cab-1", capacity: 30 }] });
  });

  it("formats saved fares for the input", () => {
    assert.equal(priceInputFromMinor(25000), "250");
    assert.equal(priceInputFromMinor(19950), "199.50");
    assert.equal(seatsTaken(cabin), 30);
  });
});

describe("flightMinutes (GEN-06)", () => {
  it("compares each local time in its own zone", () => {
    // Cairo is UTC+2 and London UTC+0 in March 2027: 10:00 CAI to 14:00 LHR is 6h.
    assert.equal(flightMinutes("2027-03-10T10:00", "Africa/Cairo", "2027-03-10T14:00", "Europe/London"), 360);
  });
  it("is null until both zones and times are known, and negative when arrival is first", () => {
    assert.equal(flightMinutes("2027-03-10T10:00", undefined, "2027-03-10T14:00", "Europe/London"), null);
    assert.equal(flightMinutes("", "Africa/Cairo", "2027-03-10T14:00", "Europe/London"), null);
    assert.equal(flightMinutes("2027-03-10T10:00", "Africa/Cairo", "2027-03-10T07:00", "Europe/London"), -60);
  });
});

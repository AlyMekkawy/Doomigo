import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ForbiddenError } from "../../../shared/errors/domain-error.ts";
import type { AirlineFlight, ListAirlineFlightsQuery } from "../domain/flight.types.ts";
import type { AirlineFlightsReadPort } from "./flight.port.ts";
import { createSearchAirlineFlightsByNumberUseCase } from "./search-airline-flights-by-number.use-case.ts";

function makeFlight(id: string, flightNumber: string): AirlineFlight {
  return {
    id,
    airlineId: "air-1",
    flightNumber,
    originAirportId: "CAI",
    destinationAirportId: "LHR",
    departureLocal: "2026-12-10T09:15",
    arrivalLocal: "2026-12-10T13:45",
    originTimeZone: "Africa/Cairo",
    destinationTimeZone: "Europe/London",
    departureUtcOffset: "+02:00",
    arrivalUtcOffset: "+00:00",
    departureLocalDate: "2026-12-10",
    departureUtc: "2026-12-10T07:15:00.000Z",
    arrivalUtc: "2026-12-10T13:45:00.000Z",
    status: "SCHEDULED",
    cabins: [],
    lastScheduleChangeAt: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
  };
}

describe("searchFlightsByNumber use case", () => {
  it("throws ForbiddenError when airlineId is missing", async () => {
    const port: AirlineFlightsReadPort = {
      async listFlights() {
        throw new Error("Should not be called");
      },
    };
    const search = createSearchAirlineFlightsByNumberUseCase(port);
    await assert.rejects(() => search("", "DG302"), ForbiddenError);
  });

  it("scans pages and filters flights by normalized flight number", async () => {
    const queries: ListAirlineFlightsQuery[] = [];
    const port: AirlineFlightsReadPort = {
      async listFlights(_id, query) {
        queries.push(query);
        return {
          items: [makeFlight("1", "DG302"), makeFlight("2", "MS777"), makeFlight("3", "DG302")],
          page: query.page,
          limit: query.limit,
          total: 3,
        };
      },
    };

    const search = createSearchAirlineFlightsByNumberUseCase(port);
    const result = await search("air-1", " dg302 ", "SCHEDULED");

    assert.equal(queries.length, 1);
    assert.deepEqual(queries[0], { status: "SCHEDULED", page: 1, limit: 100 });
    assert.equal(result.query, "DG302");
    assert.deepEqual(
      result.items.map((f) => f.id),
      ["1", "3"],
    );
    assert.equal(result.truncated, false);
  });

  it("stops after 10 full pages and says older flights were not searched", async () => {
    let calls = 0;
    const port: AirlineFlightsReadPort = {
      async listFlights(_id, query) {
        calls += 1;
        return {
          items: Array.from({ length: query.limit }, (_, i) => makeFlight(`${query.page}-${i}`, "MS777")),
          page: query.page,
          limit: query.limit,
          total: 1500,
        };
      },
    };

    const result = await createSearchAirlineFlightsByNumberUseCase(port)("air-1", "DG302");

    assert.equal(calls, 10);
    assert.equal(result.truncated, true);
  });
});

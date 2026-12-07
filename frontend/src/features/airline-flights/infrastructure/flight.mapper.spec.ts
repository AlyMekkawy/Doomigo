import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mapFlightDto, mapPaginatedFlightsDto, type FlightResponseDto } from "./flight.mapper.ts";

const sampleDto: FlightResponseDto = {
  id: "flt-1",
  airlineId: "air-1",
  flightNumber: "MS777",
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
  cabins: [
    {
      id: "cab-1",
      cabinClass: "ECONOMY",
      capacity: 160,
      seatsAvailable: 142,
      priceMinor: 450000,
      currency: "EGP",
      freeBagCount: 1,
      maxWeightKgPerBag: 23,
    },
  ],
  lastScheduleChangeAt: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};

describe("flight mapper", () => {
  it("maps a flight DTO and its cabins into domain objects", () => {
    const flight = mapFlightDto(sampleDto);
    assert.equal(flight.id, "flt-1");
    assert.equal(flight.flightNumber, "MS777");
    assert.equal(flight.cabins.length, 1);
    assert.equal(flight.cabins[0].seatsAvailable, 142);
  });

  it("maps a paginated flight list payload", () => {
    const page = mapPaginatedFlightsDto({
      items: [sampleDto],
      page: 1,
      limit: 10,
      total: 1,
    });
    assert.equal(page.total, 1);
    assert.equal(page.items[0].originAirportId, "CAI");
  });
});

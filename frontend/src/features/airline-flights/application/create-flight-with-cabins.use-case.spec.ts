import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConflictError, ValidationError } from "../../../shared/errors/domain-error.ts";
import type {
  AirlineFlight,
  CreateCabinInput,
  CreateFlightInput,
} from "../domain/flight.types.ts";
import { createCreateFlightWithCabinsUseCase } from "./create-flight-with-cabins.use-case.ts";
import type { FlightCreatePort } from "./flight.port.ts";

const sampleFlightInput: CreateFlightInput = {
  flightNumber: "MS777",
  originAirportId: "CAI",
  destinationAirportId: "LHR",
  departureLocal: "2026-11-20T10:00",
  arrivalLocal: "2026-11-20T13:30",
};

const sampleCabins: CreateCabinInput[] = [
  {
    cabinClass: "ECONOMY",
    capacity: 150,
    priceMinor: 25000,
    freeBagCount: 1,
    maxWeightKgPerBag: 23,
  },
  {
    cabinClass: "BUSINESS",
    capacity: 20,
    priceMinor: 85000,
    freeBagCount: 2,
    maxWeightKgPerBag: 32,
  },
];

function makeFlight(cabins: AirlineFlight["cabins"] = []): AirlineFlight {
  return {
    id: "flt-1",
    airlineId: "air-1",
    ...sampleFlightInput,
    originTimeZone: "Africa/Cairo",
    destinationTimeZone: "Europe/London",
    departureUtcOffset: "+02:00",
    arrivalUtcOffset: "+00:00",
    departureLocalDate: "2026-11-20",
    departureUtc: "2026-11-20T08:00:00.000Z",
    arrivalUtc: "2026-11-20T13:30:00.000Z",
    status: "SCHEDULED",
    cabins,
    lastScheduleChangeAt: null,
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
  };
}

describe("createFlightWithCabins use case", () => {
  it("creates the flight and attaches all cabins in sequence", async () => {
    const calls: string[] = [];
    const port: FlightCreatePort = {
      async createFlight() {
        calls.push("createFlight");
        return makeFlight();
      },
      async addCabin(flightId, input) {
        calls.push(`addCabin:${flightId}:${input.cabinClass}`);
        return makeFlight([
          {
            id: `cab-${input.cabinClass}`,
            ...input,
            seatsAvailable: input.capacity,
            currency: "USD",
          },
        ]);
      },
    };

    const useCase = createCreateFlightWithCabinsUseCase(port);
    const outcome = await useCase({ flight: sampleFlightInput, cabins: sampleCabins });

    assert.equal(outcome.status, "created");
    assert.deepEqual(calls, [
      "createFlight",
      "addCabin:flt-1:ECONOMY",
      "addCabin:flt-1:BUSINESS",
    ]);
  });

  it("rejects creating a flight with zero cabins before calling the port", async () => {
    let called = false;
    const port: FlightCreatePort = {
      async createFlight() {
        called = true;
        return makeFlight();
      },
      async addCabin() {
        called = true;
        return makeFlight();
      },
    };

    const useCase = createCreateFlightWithCabinsUseCase(port);
    await assert.rejects(
      () => useCase({ flight: sampleFlightInput, cabins: [] }),
      ValidationError,
    );
    assert.equal(called, false);
  });

  it("propagates errors when creating the flight itself fails", async () => {
    const port: FlightCreatePort = {
      async createFlight() {
        throw new ConflictError("Duplicate flight number", "FLIGHT_NUMBER_TAKEN");
      },
      async addCabin() {
        throw new Error("Should not be called");
      },
    };

    const useCase = createCreateFlightWithCabinsUseCase(port);
    await assert.rejects(
      () => useCase({ flight: sampleFlightInput, cabins: sampleCabins }),
      ConflictError,
    );
  });

  it("returns partial outcome when a cabin fails after flight creation and supports retry", async () => {
    let failSecond = true;
    let createCount = 0;

    const port: FlightCreatePort = {
      async createFlight() {
        createCount += 1;
        return makeFlight();
      },
      async addCabin(_flightId, input) {
        if (input.cabinClass === "BUSINESS" && failSecond) {
          throw new ValidationError("Bad capacity", { capacity: "Too many seats" });
        }
        return makeFlight([
          {
            id: `cab-${input.cabinClass}`,
            ...input,
            seatsAvailable: input.capacity,
            currency: "USD",
          },
        ]);
      },
    };

    const useCase = createCreateFlightWithCabinsUseCase(port);
    const partial = await useCase({ flight: sampleFlightInput, cabins: sampleCabins });

    assert.equal(partial.status, "partial");
    if (partial.status !== "partial") throw new Error("Expected partial");
    assert.equal(partial.failedCabinClass, "BUSINESS");
    assert.equal(partial.remainingCabins.length, 1);
    assert.equal(createCount, 1);

    // Retry only remaining cabins using createdFlight without calling createFlight again.
    failSecond = false;
    const retried = await useCase({
      flight: sampleFlightInput,
      cabins: partial.remainingCabins,
      createdFlight: partial.flight,
    });

    assert.equal(retried.status, "created");
    assert.equal(createCount, 1);
  });
});

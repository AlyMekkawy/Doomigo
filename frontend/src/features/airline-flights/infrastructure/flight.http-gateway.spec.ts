import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ConflictError,
  ForbiddenError,
  NetworkError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "../../../shared/errors/domain-error.ts";
import {
  createAirlineFlightsHttpGateway,
  createFlightCreateHttpGateway,
  createFlightEditHttpGateway,
} from "./flight.http-gateway.ts";

function fakeApiError(status: number, code: string, message: string, details?: unknown) {
  return Object.assign(new Error(message), { status, code, details });
}

const sampleFlightDto = {
  id: "flt-1",
  airlineId: "air-1",
  flightNumber: "MS777",
  originAirportId: "CAI",
  destinationAirportId: "LHR",
  departureLocal: "2026-11-20T10:00",
  arrivalLocal: "2026-11-20T13:30",
  originTimeZone: "Africa/Cairo",
  destinationTimeZone: "Europe/London",
  departureUtcOffset: "+02:00",
  arrivalUtcOffset: "+00:00",
  departureLocalDate: "2026-11-20",
  departureUtc: "2026-11-20T08:00:00.000Z",
  arrivalUtc: "2026-11-20T13:30:00.000Z",
  status: "SCHEDULED",
  cabins: [],
  lastScheduleChangeAt: null,
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:00:00.000Z",
};

describe("createAirlineFlightsHttpGateway", () => {
  it("calls /airlines/:id/flights with encoded id and query params", async () => {
    let calledPath = "";
    let calledQuery: Record<string, unknown> | undefined;

    const gateway = createAirlineFlightsHttpGateway(async (path, init) => {
      calledPath = path;
      calledQuery = init?.query;
      return { items: [], page: 2, limit: 10, total: 0 } as never;
    });

    const page = await gateway.listFlights("air-1", {
      status: "SCHEDULED",
      page: 2,
      limit: 10,
    });

    assert.equal(calledPath, "/airlines/air-1/flights");
    assert.deepEqual(calledQuery, { status: "SCHEDULED", page: 2, limit: 10 });
    assert.equal(page.page, 2);
  });

  it("maps ApiError-shaped failures to typed DomainError instances", async () => {
    const cases: Array<[Error, new (...args: never[]) => Error]> = [
      [fakeApiError(401, "UNAUTHENTICATED", "No session"), UnauthorizedError],
      [fakeApiError(403, "FORBIDDEN", "Forbidden"), ForbiddenError],
      [fakeApiError(404, "NOT_FOUND", "Missing"), NotFoundError],
      [fakeApiError(409, "CONFLICT", "Conflict"), ConflictError],
      [fakeApiError(400, "VALIDATION_FAILED", "Bad", { status: ["Invalid"] }), ValidationError],
      [fakeApiError(0, "NETWORK_ERROR", "Offline"), NetworkError],
    ];

    for (const [apiErr, ExpectedClass] of cases) {
      const gateway = createAirlineFlightsHttpGateway(async () => {
        throw apiErr;
      });
      await assert.rejects(
        () => gateway.listFlights("air-1", { page: 1, limit: 10 }),
        ExpectedClass,
      );
    }
  });
});

describe("createFlightCreateHttpGateway", () => {
  it("posts flight schedule and cabins to expected endpoints", async () => {
    const calls: Array<{ path: string; method?: string; body?: unknown }> = [];
    const gateway = createFlightCreateHttpGateway(async (path, init) => {
      calls.push({ path, method: init?.method, body: init?.body });
      return sampleFlightDto as never;
    });

    const flight = await gateway.createFlight({
      flightNumber: "MS777",
      originAirportId: "CAI",
      destinationAirportId: "LHR",
      departureLocal: "2026-11-20T10:00",
      arrivalLocal: "2026-11-20T13:30",
    });
    await gateway.addCabin(flight.id, {
      cabinClass: "ECONOMY",
      capacity: 150,
      priceMinor: 25000,
      freeBagCount: 1,
      maxWeightKgPerBag: 23,
    });

    assert.equal(calls[0].path, "/flights");
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[1].path, "/flights/flt-1/cabins");
    assert.equal(calls[1].method, "POST");
  });

  it("maps conflict and validation errors on flight/cabin mutations", async () => {
    const conflictGateway = createFlightCreateHttpGateway(async () => {
      throw fakeApiError(409, "FLIGHT_NUMBER_TAKEN", "Duplicate number");
    });
    await assert.rejects(
      () =>
        conflictGateway.createFlight({
          flightNumber: "MS777",
          originAirportId: "CAI",
          destinationAirportId: "LHR",
          departureLocal: "2026-11-20T10:00",
          arrivalLocal: "2026-11-20T13:30",
        }),
      (err: unknown) => err instanceof ConflictError && err.code === "FLIGHT_NUMBER_TAKEN",
    );
  });
});

describe("createFlightEditHttpGateway", () => {
  const airport = (code: string) => ({
    code,
    name: `${code} airport`,
    city: { id: "c1", name: "City" },
    country: { code: "EG", name: "Egypt" },
  });

  it("maps GET /flights/:id airports with each side's time zone", async () => {
    let calledPath = "";
    const gateway = createFlightEditHttpGateway(async (path) => {
      calledPath = path;
      return { ...sampleFlightDto, originAirport: airport("CAI"), destinationAirport: airport("LHR") } as never;
    });
    const flight = await gateway.getFlight("flt 1");
    assert.equal(calledPath, "/flights/flt%201");
    assert.equal(flight.originAirport.iataCode, "CAI");
    assert.equal(flight.originAirport.timeZone, "Africa/Cairo");
    assert.equal(flight.destinationAirport.timeZone, "Europe/London");
  });

  it("PATCHes only the given fields", async () => {
    let init: { method?: string; body?: unknown } | undefined;
    const gateway = createFlightEditHttpGateway(async (_path, i) => {
      init = i;
      return sampleFlightDto as never;
    });
    await gateway.updateFlight("flt-1", { departureLocal: "2026-11-20T11:00" });
    assert.equal(init?.method, "PATCH");
    assert.deepEqual(init?.body, { departureLocal: "2026-11-20T11:00" });
  });

  it("cancels with confirm, sends a trimmed reason, and drops a blank one", async () => {
    const bodies: unknown[] = [];
    const gateway = createFlightEditHttpGateway(async (path, i) => {
      assert.equal(path, "/flights/flt-1/cancel");
      bodies.push(i?.body);
      return { flight: { ...sampleFlightDto, status: "CANCELLED" }, cancelledBookings: 2, expiredBookings: 1 } as never;
    });
    const result = await gateway.cancelFlight("flt-1", "  Aircraft unavailable ");
    await gateway.cancelFlight("flt-1", "   ");
    assert.deepEqual(bodies, [{ confirm: true, reason: "Aircraft unavailable" }, { confirm: true }]);
    assert.equal(result.flight.status, "CANCELLED");
    assert.equal(result.cancelledBookings, 2);
  });

  it("maps a 409 to ConflictError with its code", async () => {
    const gateway = createFlightEditHttpGateway(async () => {
      throw fakeApiError(409, "FLIGHT_HAS_BOOKINGS", "Has bookings");
    });
    await assert.rejects(gateway.updateFlight("flt-1", { originAirportId: "ALX" }), (err) => {
      assert.ok(err instanceof ConflictError);
      assert.equal(err.code, "FLIGHT_HAS_BOOKINGS");
      return true;
    });
  });
});

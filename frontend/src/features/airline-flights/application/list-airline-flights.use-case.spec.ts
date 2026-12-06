import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ForbiddenError } from "../../../shared/errors/domain-error.ts";
import type { AirlineFlightsPage, ListAirlineFlightsQuery } from "../domain/flight.types.ts";
import type { AirlineFlightsReadPort } from "./flight.port.ts";
import { createListAirlineFlightsUseCase } from "./list-airline-flights.use-case.ts";

function makeFakePort(
  handler?: (airlineId: string, query: ListAirlineFlightsQuery) => Promise<AirlineFlightsPage>,
) {
  const calls: Array<{ airlineId: string; query: ListAirlineFlightsQuery }> = [];
  const port: AirlineFlightsReadPort = {
    async listFlights(airlineId, query) {
      calls.push({ airlineId, query });
      if (handler) return handler(airlineId, query);
      return { items: [], page: query.page, limit: query.limit, total: 0 };
    },
  };
  return { port, calls };
}

describe("listAirlineFlights use case", () => {
  it("throws ForbiddenError when airlineId is missing and does not call the port", async () => {
    const { port, calls } = makeFakePort();
    const listAirlineFlights = createListAirlineFlightsUseCase(port);

    await assert.rejects(() => listAirlineFlights(null, {}), ForbiddenError);
    await assert.rejects(() => listAirlineFlights("  ", {}), ForbiddenError);
    assert.equal(calls.length, 0);
  });

  it("normalizes raw search params before calling the read port", async () => {
    const { port, calls } = makeFakePort(async (_id, query) => ({
      items: [],
      page: query.page,
      limit: query.limit,
      total: 42,
    }));
    const listAirlineFlights = createListAirlineFlightsUseCase(port);

    const result = await listAirlineFlights("airline-1", {
      status: "departed",
      page: "2",
      limit: "20",
    });

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      airlineId: "airline-1",
      query: { status: "DEPARTED", page: 2, limit: 20 },
    });
    assert.equal(result.total, 42);
    assert.deepEqual(result.query, { status: "DEPARTED", page: 2, limit: 20 });
  });

  it("propagates domain errors thrown by the port", async () => {
    const { port } = makeFakePort(async () => {
      throw new ForbiddenError("Another airline");
    });
    const listAirlineFlights = createListAirlineFlightsUseCase(port);

    await assert.rejects(
      () => listAirlineFlights("airline-2", {}),
      (err: unknown) => err instanceof ForbiddenError && err.message === "Another airline",
    );
  });
});

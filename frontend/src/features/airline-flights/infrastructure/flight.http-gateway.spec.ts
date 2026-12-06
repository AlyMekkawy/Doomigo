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
import { createAirlineFlightsHttpGateway } from "./flight.http-gateway.ts";

function fakeApiError(status: number, code: string, message: string, details?: unknown) {
  return Object.assign(new Error(message), { status, code, details });
}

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

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ForbiddenAuditError,
  NetworkAuditError,
  UnauthorizedAuditError,
  ValidationAuditError,
} from "./audit-log.errors.ts";
import { createAuditLogsHttpGateway } from "./audit-log.http-gateway.ts";

function fakeApiError(status: number, code: string, message: string, details?: unknown) {
  return Object.assign(new Error(message), { status, code, details });
}

describe("createAuditLogsHttpGateway", () => {
  it("calls /admin/audit-logs with filter and pagination query params", async () => {
    let calledPath = "";
    let calledQuery: Record<string, unknown> | undefined;

    const gateway = createAuditLogsHttpGateway(async (path, init) => {
      calledPath = path;
      calledQuery = init?.query;
      return { items: [], page: 2, limit: 10, total: 0 } as never;
    });

    const page = await gateway.listAuditLogs({
      page: 2,
      limit: 10,
      action: "ACCOUNT_SUSPENDED",
      targetType: "USER",
      from: "2026-11-01",
      to: "2026-11-30",
    });

    assert.equal(calledPath, "/admin/audit-logs");
    assert.equal(calledQuery?.action, "ACCOUNT_SUSPENDED");
    assert.equal(calledQuery?.targetType, "USER");
    assert.equal(calledQuery?.page, 2);
    assert.equal(page.page, 2);
  });

  it("maps ApiError statuses to typed audit log errors", async () => {
    const cases: Array<[Error, new (...args: never[]) => Error]> = [
      [fakeApiError(401, "UNAUTHENTICATED", "No session"), UnauthorizedAuditError],
      [fakeApiError(403, "FORBIDDEN", "Admins only"), ForbiddenAuditError],
      [fakeApiError(400, "VALIDATION_FAILED", "Bad range", { to: ["to before from"] }), ValidationAuditError],
      [fakeApiError(0, "NETWORK_ERROR", "Offline"), NetworkAuditError],
    ];

    for (const [apiErr, ExpectedClass] of cases) {
      const gateway = createAuditLogsHttpGateway(async () => {
        throw apiErr;
      });
      await assert.rejects(
        () => gateway.listAuditLogs({ page: 1, limit: 10 }),
        ExpectedClass,
      );
    }
  });
});

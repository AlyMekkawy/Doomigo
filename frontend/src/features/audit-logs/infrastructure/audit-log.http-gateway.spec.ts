import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createAuditLogsHttpGateway } from "./audit-log.http-gateway.ts";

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

  it("passes request errors through unchanged", async () => {
    const failure = Object.assign(new Error("Bad range"), { status: 400, code: "VALIDATION_FAILED" });
    const gateway = createAuditLogsHttpGateway(async () => {
      throw failure;
    });
    await assert.rejects(
      () => gateway.listAuditLogs({ page: 1, limit: 10 }),
      (err) => err === failure,
    );
  });
});

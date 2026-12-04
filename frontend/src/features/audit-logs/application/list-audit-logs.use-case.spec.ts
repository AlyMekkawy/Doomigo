import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AuditLogsPage, ListAuditLogsQuery } from "../domain/audit-log.types.ts";
import type { AuditLogsReadPort } from "./audit-log.port.ts";
import { createListAuditLogsUseCase } from "./list-audit-logs.use-case.ts";

function makeFakePort(handler?: (query: ListAuditLogsQuery) => Promise<AuditLogsPage>) {
  const calls: ListAuditLogsQuery[] = [];
  const port: AuditLogsReadPort = {
    async listAuditLogs(query) {
      calls.push(query);
      if (handler) return handler(query);
      return { items: [], page: query.page, limit: query.limit, total: 0 };
    },
  };
  return { port, calls };
}

describe("listAuditLogs use case", () => {
  it("normalizes raw search params before querying the port", async () => {
    const { port, calls } = makeFakePort(async (query) => ({
      items: [],
      page: query.page,
      limit: query.limit,
      total: 12,
    }));
    const listAuditLogs = createListAuditLogsUseCase(port);

    const result = await listAuditLogs({
      action: "flight_cancelled",
      targetType: "flight",
      from: "2026-11-01",
      to: "2026-11-30",
      page: "2",
    });

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      page: 2,
      limit: 10,
      action: "FLIGHT_CANCELLED",
      actorUserId: undefined,
      targetType: "FLIGHT",
      targetId: undefined,
      from: "2026-11-01",
      to: "2026-11-30",
    });
    assert.equal(result.total, 12);
    assert.equal(result.query.page, 2);
  });

  it("propagates errors thrown by the port", async () => {
    const { port } = makeFakePort(async () => {
      throw new Error("Admin required");
    });
    const listAuditLogs = createListAuditLogsUseCase(port);

    await assert.rejects(() => listAuditLogs({}), /Admin required/);
  });
});

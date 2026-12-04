import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mapAuditLogDto, mapPaginatedAuditLogsDto, type AdminAuditLogItemDto } from "./audit-log.mapper.ts";

const sampleDto: AdminAuditLogItemDto = {
  id: "log-1",
  actor: {
    id: null,
    role: "SYSTEM",
    name: null,
    email: null,
  },
  action: "LATE_PAYMENT_AUTO_REFUND",
  targetType: "FLIGHT_BOOKING",
  targetId: "672d2427a1b2c3d4e5f6a7b8",
  metadata: { amountMinor: 25000 },
  ip: null,
  createdAt: "2026-11-28T14:20:00.000Z",
};

describe("audit log mapper", () => {
  it("maps SYSTEM entries and nullable fields cleanly", () => {
    const mapped = mapAuditLogDto(sampleDto);
    assert.equal(mapped.actor.role, "SYSTEM");
    assert.equal(mapped.actor.name, null);
    assert.deepEqual(mapped.metadata, { amountMinor: 25000 });
  });

  it("maps paginated audit log payloads", () => {
    const page = mapPaginatedAuditLogsDto({
      items: [sampleDto],
      page: 1,
      limit: 10,
      total: 1,
    });
    assert.equal(page.total, 1);
    assert.equal(page.items[0].action, "LATE_PAYMENT_AUTO_REFUND");
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_AUDIT_LOGS_LIMIT,
  DEFAULT_AUDIT_LOGS_PAGE,
  MAX_AUDIT_LOGS_LIMIT,
  buildAuditLogsHref,
  formatAuditActionLabel,
  formatAuditActorPrimary,
  formatTargetTypeLabel,
  lastAuditLogsPage,
  normalizeAuditLogsQuery,
  validateAuditFilterDraft,
} from "./audit-log.rules.ts";

const VALID_OID_1 = "672d2427a1b2c3d4e5f6a7b8";
const VALID_OID_2 = "672d2427a1b2c3d4e5f6a7b9";

describe("normalizeAuditLogsQuery", () => {
  it("uses defaults when search params are empty", () => {
    assert.deepEqual(normalizeAuditLogsQuery({}), {
      page: DEFAULT_AUDIT_LOGS_PAGE,
      limit: DEFAULT_AUDIT_LOGS_LIMIT,
      action: undefined,
      actorUserId: undefined,
      targetType: undefined,
      targetId: undefined,
      from: undefined,
      to: undefined,
    });
  });

  it("normalizes valid action, targetType, ObjectIds, dates, and pagination", () => {
    assert.deepEqual(
      normalizeAuditLogsQuery({
        action: "account_suspended",
        targetType: "user",
        actorUserId: VALID_OID_1,
        targetId: VALID_OID_2,
        from: "2026-11-01",
        to: "2026-11-30",
        page: "3",
        limit: "25",
      }),
      {
        page: 3,
        limit: 25,
        action: "ACCOUNT_SUSPENDED",
        targetType: "USER",
        actorUserId: VALID_OID_1,
        targetId: VALID_OID_2,
        from: "2026-11-01",
        to: "2026-11-30",
      },
    );
  });

  it("drops invalid ObjectIds, impossible calendar dates, reversed ranges, and clamps limit", () => {
    assert.deepEqual(
      normalizeAuditLogsQuery({
        action: "UNKNOWN",
        actorUserId: "not-an-id",
        targetId: "123",
        from: "2026-11-15",
        to: "2026-11-10",
        page: "0",
        limit: "999",
      }),
      {
        page: DEFAULT_AUDIT_LOGS_PAGE,
        limit: MAX_AUDIT_LOGS_LIMIT,
        action: undefined,
        actorUserId: undefined,
        targetType: undefined,
        targetId: undefined,
        from: "2026-11-15",
        to: undefined,
      },
    );
  });
});

describe("buildAuditLogsHref", () => {
  it("leaves out the default page and limit", () => {
    assert.equal(buildAuditLogsHref(normalizeAuditLogsQuery({})), "/manage/audit-logs");
  });

  it("keeps every filter, the page and a custom limit when parsed again", () => {
    const query = normalizeAuditLogsQuery({
      action: "REFUND_ISSUED",
      targetType: "PAYMENT",
      actorUserId: VALID_OID_1,
      targetId: VALID_OID_2,
      from: "2026-11-01",
      to: "2026-11-30",
      page: "2",
      limit: "25",
    });
    const params = new URL(buildAuditLogsHref(query), "http://doomigo.local").searchParams;
    assert.deepEqual(normalizeAuditLogsQuery(Object.fromEntries(params)), query);
  });
});

describe("lastAuditLogsPage", () => {
  it("rounds up and is never below 1", () => {
    assert.equal(lastAuditLogsPage(12, 10), 2);
    assert.equal(lastAuditLogsPage(20, 10), 2);
    assert.equal(lastAuditLogsPage(0, 10), 1);
  });
});

describe("validateAuditFilterDraft", () => {
  it("flags malformed ObjectIds and reversed date ranges", () => {
    const errors = validateAuditFilterDraft({
      actorUserId: "bad",
      targetId: "bad-id",
      from: "2026-11-20",
      to: "2026-11-10",
    });
    assert.ok(errors.actorUserId);
    assert.ok(errors.targetId);
    assert.ok(errors.to);
  });

  it("returns no errors for valid filters", () => {
    const errors = validateAuditFilterDraft({
      actorUserId: VALID_OID_1,
      targetId: VALID_OID_2,
      from: "2026-11-01",
      to: "2026-11-30",
    });
    assert.deepEqual(errors, {});
  });
});

describe("audit log display helpers", () => {
  it("formats actions, targets, and system vs user actors cleanly", () => {
    assert.equal(formatAuditActionLabel("MODERATOR_CREATED"), "Moderator created");
    assert.equal(formatTargetTypeLabel("CONTENT_REPORT"), "Content report");
    assert.equal(formatTargetTypeLabel("CUSTOM_ITEM"), "Custom Item");
    assert.equal(
      formatAuditActorPrimary({ id: null, role: "SYSTEM", name: null, email: null }),
      "System",
    );
    assert.equal(
      formatAuditActorPrimary({
        id: VALID_OID_1,
        role: "ADMIN",
        name: "Doomigo Admin",
        email: "admin@example.com",
      }),
      "Doomigo Admin",
    );
  });
});

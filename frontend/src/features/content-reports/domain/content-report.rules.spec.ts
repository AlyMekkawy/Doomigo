import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildContentReportsHref,
  contextHref,
  excerptPreview,
  lastReportsPage,
  nextSelectionAfter,
  normalizeContentReportsQuery,
} from "./content-report.rules.ts";
import type { ContentReport } from "./content-report.types.ts";

const report = (id: string): ContentReport => ({
  id,
  targetType: "COMMENT",
  targetId: `t${id}`,
  targetOwnerId: "o",
  targetExcerpt: "text",
  reason: "SPAM",
  details: null,
  status: "OPEN",
  reporterUserId: "r",
  reporterName: "Reporter",
  targetOwnerName: "Owner",
  reviewerName: null,
  resolutionAction: null,
  resolutionNote: null,
  reviewedBy: null,
  reviewedAt: null,
  createdAt: "2026-12-01T10:00:00.000Z",
});

describe("normalizeContentReportsQuery", () => {
  it("defaults to open reports of every type, page 1, 10 per page", () => {
    assert.deepEqual(normalizeContentReportsQuery({}), {
      page: 1,
      limit: 10,
      status: "OPEN",
      targetType: undefined,
    });
  });

  it("accepts known values case-insensitively", () => {
    assert.deepEqual(normalizeContentReportsQuery({ status: "resolved", type: "blog_post", page: "3" }), {
      page: 3,
      limit: 10,
      status: "RESOLVED",
      targetType: "BLOG_POST",
    });
  });

  it("drops unknown status, type and bad pages", () => {
    const q = normalizeContentReportsQuery({ status: "closed", type: "flight", page: "-2" });
    assert.equal(q.status, "OPEN");
    assert.equal(q.targetType, undefined);
    assert.equal(q.page, 1);
  });
});

describe("buildContentReportsHref", () => {
  it("leaves defaults out", () => {
    assert.equal(buildContentReportsHref({ page: 1, limit: 10, status: "OPEN" }), "/manage/reports");
  });

  it("round-trips through normalize", () => {
    const query = { page: 2, limit: 10, status: "RESOLVED" as const, targetType: "REVIEW" as const };
    const href = buildContentReportsHref(query);
    assert.equal(href, "/manage/reports?status=resolved&type=review&page=2");
    const params = Object.fromEntries(new URL(href, "http://x").searchParams);
    assert.deepEqual(normalizeContentReportsQuery(params), query);
  });
});

describe("nextSelectionAfter", () => {
  const a = report("a"), b = report("b"), c = report("c"), d = report("d");

  it("opens the report that followed the resolved one", () => {
    assert.equal(nextSelectionAfter([a, b, c], [a, c], "b"), "c");
  });

  it("skips followers that were resolved with it (same content)", () => {
    assert.equal(nextSelectionAfter([a, b, c, d], [a, d], "b"), "d");
  });

  it("falls back to the one before when it was last", () => {
    assert.equal(nextSelectionAfter([a, b, c], [a, b], "c"), "b");
  });

  it("returns null when the queue is empty", () => {
    assert.equal(nextSelectionAfter([a], [], "a"), null);
  });
});

describe("helpers", () => {
  it("lastReportsPage is at least 1", () => {
    assert.equal(lastReportsPage(0, 10), 1);
    assert.equal(lastReportsPage(21, 10), 3);
  });

  it("excerptPreview takes the first non-empty line", () => {
    assert.equal(excerptPreview("\n  \nFirst line\nSecond"), "First line");
    assert.equal(excerptPreview("x".repeat(100)), `${"x".repeat(90)}…`);
  });

  it("contextHref links stories and itineraries only", () => {
    assert.equal(contextHref({ targetType: "BLOG_POST", targetId: "p1" }), "/stories/p1");
    assert.equal(contextHref({ targetType: "ITINERARY", targetId: "i1" }), "/itineraries/i1");
    assert.equal(contextHref({ targetType: "COMMENT", targetId: "c1" }), null);
  });
});

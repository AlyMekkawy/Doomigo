import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { barWidth, buildAnalyticsHref, expiredOf, normalizeAnalyticsQuery, percentOf, periodPhrase } from "./analytics.rules.ts";

// 9 Dec 2026, 12:00 UTC = 14:00 in Cairo.
const NOW = Date.UTC(2026, 11, 9, 12);

describe("normalizeAnalyticsQuery", () => {
  it("defaults to the last 30 days in Cairo when no dates are in the URL", () => {
    assert.deepEqual(normalizeAnalyticsQuery({}, NOW), { from: "2026-11-10", to: "2026-12-09", type: undefined, status: undefined, providerId: undefined, page: 1 });
  });

  it("treats empty date keys as an open period (all time)", () => {
    const q = normalizeAnalyticsQuery({ from: "", to: "" }, NOW);
    assert.equal(q.from, undefined);
    assert.equal(q.to, undefined);
  });

  it("drops impossible values instead of sending a request the API rejects", () => {
    const q = normalizeAnalyticsQuery({ from: "2026-10-31", to: "2026-10-01", type: "ship", status: "lost", providerId: "abc", page: "0" }, NOW);
    assert.deepEqual(q, { from: "2026-10-31", to: undefined, type: undefined, status: undefined, providerId: undefined, page: 1 });
  });

  it("round-trips through the URL", () => {
    const q = { from: "2026-10-01", to: "2026-10-31", type: "HOTEL", status: "PENDING_PAYMENT", providerId: "65a1b2c3d4e5f6a7b8c9d0e1", page: 2 } as const;
    const href = buildAnalyticsHref(q);
    assert.equal(href, "/manage/analytics?from=2026-10-01&to=2026-10-31&type=hotel&status=pending_payment&providerId=65a1b2c3d4e5f6a7b8c9d0e1&page=2");
    const params = Object.fromEntries(new URL(href, "http://x").searchParams);
    assert.deepEqual(normalizeAnalyticsQuery(params, NOW), q);
  });

  it("keeps all time across a reload", () => {
    const params = Object.fromEntries(new URL(buildAnalyticsHref({ page: 1 }), "http://x").searchParams);
    assert.equal(normalizeAnalyticsQuery(params, NOW).from, undefined);
  });
});

describe("percentOf and barWidth", () => {
  it("never divides by zero", () => {
    assert.equal(percentOf(3, 0), 0);
    assert.equal(barWidth(5, 0), 0);
  });

  it("rounds shares and keeps a tiny non-zero bar visible", () => {
    assert.equal(percentOf(2, 3), 67);
    assert.equal(barWidth(1, 1000), 1);
    assert.equal(barWidth(500, 1000), 50);
    assert.equal(barWidth(0, 1000), 0);
  });
});

describe("expiredOf and periodPhrase", () => {
  it("finds the expired holds the API counts in the total only, never below zero", () => {
    assert.equal(expiredOf({ totalBookings: 40, paidBookings: 28, pendingBookings: 4, cancelledBookings: 6 }), 2);
    assert.equal(expiredOf({ totalBookings: 1, paidBookings: 1, pendingBookings: 1, cancelledBookings: 0 }), 0);
  });

  it("reads as a sentence for every period shape", () => {
    const f = (d: string) => d;
    assert.equal(periodPhrase({ from: "a", to: "b" }, f), "from a to b");
    assert.equal(periodPhrase({ from: "a" }, f), "since a");
    assert.equal(periodPhrase({ to: "b" }, f), "up to b");
    assert.equal(periodPhrase({}, f), "across all time");
  });

  it("caps a share at a full bar", () => {
    assert.equal(barWidth(120, 100), 100);
  });
});

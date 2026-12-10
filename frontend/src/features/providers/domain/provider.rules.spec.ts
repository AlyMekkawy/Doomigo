import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildProvidersHref,
  hasProviderFilters,
  lastProvidersPage,
  normalizeProvidersQuery,
  statusChangeCopy,
} from "./provider.rules.ts";

describe("normalizeProvidersQuery", () => {
  it("defaults to every provider, page 1, 10 per page", () => {
    assert.deepEqual(normalizeProvidersQuery({}), { page: 1, limit: 10, status: undefined, type: undefined, q: undefined });
  });

  it("reads known values in any case and trims the search", () => {
    assert.deepEqual(normalizeProvidersQuery({ status: "inactive", type: "AIRLINE", q: "  nile ", page: "2" }), {
      page: 2,
      limit: 10,
      status: "INACTIVE",
      type: "airline",
      q: "nile",
    });
  });

  it("drops unknown values, blank searches and bad pages; caps the search at 100", () => {
    const q = normalizeProvidersQuery({ status: "deleted", type: "train", q: "   ", page: "0" });
    assert.equal(q.status, undefined);
    assert.equal(q.type, undefined);
    assert.equal(q.q, undefined);
    assert.equal(q.page, 1);
    assert.equal(normalizeProvidersQuery({ q: "x".repeat(150) }).q?.length, 100);
  });
});

describe("buildProvidersHref", () => {
  it("leaves defaults out and round-trips", () => {
    assert.equal(buildProvidersHref({ page: 1, limit: 10 }), "/manage/providers");
    const query = { page: 3, limit: 10, status: "ACTIVE" as const, type: "hotel" as const, q: "nile palace" };
    const href = buildProvidersHref(query);
    const params = Object.fromEntries(new URL(href, "http://x").searchParams);
    assert.deepEqual(normalizeProvidersQuery(params), query);
  });
});

describe("helpers", () => {
  it("lastProvidersPage is at least 1", () => {
    assert.equal(lastProvidersPage(0, 10), 1);
    assert.equal(lastProvidersPage(11, 10), 2);
  });

  it("hasProviderFilters", () => {
    assert.equal(hasProviderFilters({ page: 2, limit: 10 }), false);
    assert.equal(hasProviderFilters({ page: 1, limit: 10, q: "a" }), true);
  });

  it("statusChangeCopy names the provider and its listings", () => {
    const off = statusChangeCopy({ name: "Nile Palace", type: "hotel" }, "deactivate");
    assert.equal(off.title, "Deactivate Nile Palace?");
    assert.equal(off.confirmLabel, "Deactivate hotel");
    assert.ok(off.effects[0].startsWith("Its rooms"));
    assert.ok(off.effects.some((e) => e.includes("confirmed bookings stay valid")));
    const on = statusChangeCopy({ name: "Doomigo Air", type: "airline" }, "reactivate");
    assert.equal(on.doneTitle, "Doomigo Air reactivated");
    assert.equal(off.conflictTitle, "Nile Palace was already deactivated");
    assert.equal(on.conflictTitle, "Doomigo Air was already active");
    assert.ok(on.effects[0].startsWith("Its flights"));
  });
});

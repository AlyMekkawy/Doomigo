import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  actionCopy,
  availableActions,
  buildAccountsHref,
  hasAccountFilters,
  lastAccountsPage,
  noActionsReason,
  normalizeAccountsQuery,
} from "./account.rules.ts";

describe("normalizeAccountsQuery", () => {
  it("defaults to every account, page 1, 10 per page", () => {
    assert.deepEqual(normalizeAccountsQuery({}), { page: 1, limit: 10, search: undefined, role: undefined, status: undefined });
  });

  it("reads known values in any case, trims the search and caps it at 100", () => {
    assert.deepEqual(normalizeAccountsQuery({ q: "  mona ", role: "hotel_moderator", status: "Suspended", page: "2" }), {
      page: 2,
      limit: 10,
      search: "mona",
      role: "HOTEL_MODERATOR",
      status: "SUSPENDED",
    });
    assert.equal(normalizeAccountsQuery({ q: "x".repeat(150) }).search?.length, 100);
  });

  it("drops unknown values and bad pages", () => {
    const q = normalizeAccountsQuery({ role: "guest", status: "banned", page: "-1", q: "  " });
    assert.equal(q.role, undefined);
    assert.equal(q.status, undefined);
    assert.equal(q.search, undefined);
    assert.equal(q.page, 1);
  });
});

describe("buildAccountsHref", () => {
  it("leaves defaults out and round-trips", () => {
    assert.equal(buildAccountsHref({ page: 1, limit: 10 }), "/manage/accounts");
    const query = { page: 3, limit: 10, search: "mona adel", role: "TRAVELER" as const, status: "ACTIVE" as const };
    const params = Object.fromEntries(new URL(buildAccountsHref(query), "http://x").searchParams);
    assert.deepEqual(normalizeAccountsQuery(params), query);
  });
});

describe("actions", () => {
  it("offers suspend or reactivate plus reset, and nothing for admins or deactivated accounts", () => {
    assert.deepEqual(availableActions({ role: "TRAVELER", status: "ACTIVE" }), ["suspend", "reset"]);
    assert.deepEqual(availableActions({ role: "HOTEL_MODERATOR", status: "SUSPENDED" }), ["reactivate", "reset"]);
    assert.deepEqual(availableActions({ role: "ADMIN", status: "ACTIVE" }), []);
    assert.deepEqual(availableActions({ role: "TRAVELER", status: "DEACTIVATED" }), []);
    assert.ok(noActionsReason({ role: "ADMIN", status: "ACTIVE" }));
    assert.equal(noActionsReason({ role: "TRAVELER", status: "ACTIVE" }), null);
  });

  it("actionCopy names the person and says whether a reason is taken", () => {
    const s = actionCopy({ name: "Mona Adel" }, "suspend");
    assert.equal(s.title, "Suspend Mona Adel?");
    assert.equal(s.conflictTitle, "Mona Adel is already suspended");
    assert.equal(actionCopy({ name: "Mona Adel" }, "reactivate").conflictTitle, "Mona Adel is already active");
    assert.ok(s.effects.some((e) => e.includes("bookings stay valid")));
    assert.equal(s.takesReason, true);
    assert.equal(actionCopy({ name: "Mona Adel" }, "reset").takesReason, false);
    assert.equal(actionCopy({ name: "Mona Adel" }, "reactivate").destructive, false);
  });

  it("helpers", () => {
    assert.equal(lastAccountsPage(0, 10), 1);
    assert.equal(lastAccountsPage(31, 10), 4);
    assert.equal(hasAccountFilters({ page: 2, limit: 10 }), false);
    assert.equal(hasAccountFilters({ page: 1, limit: 10, role: "ADMIN" }), true);
  });
});

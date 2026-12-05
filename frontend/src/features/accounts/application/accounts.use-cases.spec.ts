import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createChangeAccountStatusUseCase,
  createListAccountsUseCase,
  ReasonTooLongError,
} from "./accounts.use-cases.ts";

describe("accounts use cases", () => {
  it("list always asks for 10 per page", async () => {
    let seen: unknown;
    const list = createListAccountsUseCase({
      async listAccounts(query) {
        seen = query;
        return { items: [], page: query.page, limit: query.limit, total: 0 };
      },
    });
    await list({ page: 2, limit: 50, role: "TRAVELER" });
    assert.deepEqual(seen, { page: 2, limit: 10, role: "TRAVELER" });
  });

  it("status change trims the reason and refuses one over 500 characters", async () => {
    const calls: unknown[][] = [];
    const change = createChangeAccountStatusUseCase({
      async setAccountStatus(...args) {
        calls.push(args);
        return { status: args[1] === "suspend" ? "SUSPENDED" : "ACTIVE" };
      },
    });
    await change("u1", "suspend", "  spam  ");
    await change("u1", "reactivate", "   ");
    assert.deepEqual(calls, [["u1", "suspend", "spam"], ["u1", "reactivate", undefined]]);
    await assert.rejects(() => change("u1", "suspend", "x".repeat(501)), ReasonTooLongError);
    assert.equal(calls.length, 2);
  });
});

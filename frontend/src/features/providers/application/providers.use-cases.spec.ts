import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createChangeProviderStatusUseCase, ReasonTooLongError } from "./change-provider-status.use-case.ts";
import { createListProvidersUseCase } from "./list-providers.use-case.ts";

describe("listProviders use case", () => {
  it("always asks for 10 per page", async () => {
    let seen: unknown;
    const list = createListProvidersUseCase({
      async listProviders(query) {
        seen = query;
        return { items: [], page: query.page, limit: query.limit, total: 0 };
      },
    });
    await list({ page: 2, limit: 99, type: "hotel" });
    assert.deepEqual(seen, { page: 2, limit: 10, type: "hotel" });
  });
});

describe("changeProviderStatus use case", () => {
  function setup() {
    const calls: unknown[][] = [];
    const change = createChangeProviderStatusUseCase({
      async setProviderActive(...args) {
        calls.push(args);
        return { isActive: args[2] };
      },
    });
    return { change, calls };
  }

  it("maps the action to active true or false and trims the reason", async () => {
    const { change, calls } = setup();
    await change({ id: "h1", type: "hotel" }, "deactivate", "  fraud  ");
    await change({ id: "a1", type: "airline" }, "reactivate", "   ");
    assert.deepEqual(calls, [
      ["hotel", "h1", false, "fraud"],
      ["airline", "a1", true, undefined],
    ]);
  });

  it("refuses a reason over 500 characters without calling the API", async () => {
    const { change, calls } = setup();
    await assert.rejects(() => change({ id: "h1", type: "hotel" }, "deactivate", "x".repeat(501)), ReasonTooLongError);
    assert.equal(calls.length, 0);
  });
});

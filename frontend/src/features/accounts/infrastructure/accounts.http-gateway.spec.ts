import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ApiInit } from "../../../lib/api.ts";
import { createAccountsHttpGateway } from "./accounts.http-gateway.ts";

describe("createAccountsHttpGateway", () => {
  it("lists with search, role and status", async () => {
    let path = "";
    let init: ApiInit | undefined;
    const gateway = createAccountsHttpGateway(async (p, i) => {
      path = p;
      init = i;
      return { items: [{ id: "u1", name: "Mona", email: "m@x.io", role: "TRAVELER", status: "ACTIVE" }], page: 1, limit: 10, total: 1 } as never;
    });
    const page = await gateway.listAccounts({ page: 1, limit: 10, search: "mona", role: "TRAVELER", status: "ACTIVE" });
    assert.equal(path, "/admin/accounts");
    assert.deepEqual(init?.query, { search: "mona", role: "TRAVELER", status: "ACTIVE", page: 1, limit: 10 });
    assert.equal(page.items[0].registeredAt, null);
  });

  it("suspends and reactivates by path, with the reason only when given", async () => {
    const seen: Array<{ path: string; init?: ApiInit }> = [];
    const gateway = createAccountsHttpGateway(async (path, init) => {
      seen.push({ path, init });
      return { id: "u1", status: path.endsWith("suspend") ? "SUSPENDED" : "ACTIVE" } as never;
    });
    assert.deepEqual(await gateway.setAccountStatus("u1", "suspend", "spam"), { status: "SUSPENDED" });
    assert.deepEqual(await gateway.setAccountStatus("u1", "reactivate"), { status: "ACTIVE" });
    assert.equal(seen[0].path, "/admin/accounts/u1/suspend");
    assert.equal(seen[0].init?.method, "PATCH");
    assert.deepEqual(seen[0].init?.body, { reason: "spam" });
    assert.deepEqual(seen[1].init?.body, {});
  });

  it("resets a password with POST and no body", async () => {
    let init: ApiInit | undefined;
    let path = "";
    const gateway = createAccountsHttpGateway(async (p, i) => {
      path = p;
      init = i;
      return { userId: "u1", temporaryPassword: "Tmp9x2kQ7", mustChangePassword: true } as never;
    });
    assert.deepEqual(await gateway.resetPassword("u1"), { temporaryPassword: "Tmp9x2kQ7" });
    assert.equal(path, "/admin/users/u1/reset-password");
    assert.equal(init?.method, "POST");
    assert.equal(init?.body, undefined);
  });
});

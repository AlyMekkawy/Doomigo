import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ApiInit } from "../../../lib/api.ts";
import { createProvidersHttpGateway } from "./providers.http-gateway.ts";

describe("createProvidersHttpGateway", () => {
  it("lists with filters and maps rows", async () => {
    let path = "";
    let init: ApiInit | undefined;
    const gateway = createProvidersHttpGateway(async (p, i) => {
      path = p;
      init = i;
      return { items: [{ id: "h1", type: "hotel", name: "Nile Palace", isActive: true }], page: 1, limit: 10, total: 1 } as never;
    });
    const page = await gateway.listProviders({ page: 1, limit: 10, status: "ACTIVE", type: "hotel", q: "nile" });
    assert.equal(path, "/admin/providers");
    assert.deepEqual(init?.query, { status: "ACTIVE", type: "hotel", q: "nile", page: 1, limit: 10 });
    assert.equal(page.items[0].createdAt, null);
  });

  it("deactivates and reactivates by path, with the reason only when given", async () => {
    const seen: Array<{ path: string; init?: ApiInit }> = [];
    const gateway = createProvidersHttpGateway(async (path, init) => {
      seen.push({ path, init });
      return { isActive: path.endsWith("reactivate") } as never;
    });
    assert.deepEqual(await gateway.setProviderActive("hotel", "h1", false, "fraud"), { isActive: false });
    assert.deepEqual(await gateway.setProviderActive("airline", "a1", true), { isActive: true });
    assert.equal(seen[0].path, "/admin/providers/hotel/h1/deactivate");
    assert.equal(seen[0].init?.method, "PATCH");
    assert.deepEqual(seen[0].init?.body, { reason: "fraud" });
    assert.equal(seen[1].path, "/admin/providers/airline/a1/reactivate");
    assert.deepEqual(seen[1].init?.body, {});
  });

  it("passes request errors through unchanged", async () => {
    const failure = Object.assign(new Error("already"), { status: 409 });
    const gateway = createProvidersHttpGateway(async () => {
      throw failure;
    });
    await assert.rejects(() => gateway.setProviderActive("hotel", "h1", false), (err) => err === failure);
  });
});

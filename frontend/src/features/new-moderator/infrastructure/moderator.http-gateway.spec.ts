import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ApiInit } from "../../../lib/api.ts";
import { createModeratorsHttpGateway } from "./moderator.http-gateway.ts";

describe("createModeratorsHttpGateway", () => {
  it("posts the moderator and maps the response", async () => {
    let path = "";
    let init: ApiInit | undefined;
    const gateway = createModeratorsHttpGateway(async (p, i) => {
      path = p;
      init = i;
      return { id: "u1", name: "Mona Adel", email: "mona@example.com", role: "HOTEL_MODERATOR", provider: { type: "HOTEL", id: "h1" }, mustChangePassword: true } as never;
    });
    const body = { name: "Mona Adel", email: "mona@example.com", role: "HOTEL_MODERATOR" as const, providerId: "h1", temporaryPassword: "Temp1234" };
    const created = await gateway.createModerator(body);
    assert.equal(path, "/admin/moderators");
    assert.equal(init?.method, "POST");
    assert.deepEqual(init?.body, body);
    assert.equal(created.providerId, "h1");
    assert.equal(created.mustChangePassword, true);
  });

  it("searches only active providers of the given type", async () => {
    let init: ApiInit | undefined;
    const gateway = createModeratorsHttpGateway(async (_p, i) => {
      init = i;
      return { items: [{ id: "h1", type: "hotel", name: "Nile", isActive: true }, { id: "h2", type: "hotel", name: "Old", isActive: false }] } as never;
    });
    const options = await gateway.searchActiveProviders("hotel", "ni", 8);
    assert.deepEqual(init?.query, { type: "hotel", status: "ACTIVE", q: "ni", limit: 8 });
    assert.deepEqual(options, [{ id: "h1", name: "Nile", type: "hotel" }]);
  });
});

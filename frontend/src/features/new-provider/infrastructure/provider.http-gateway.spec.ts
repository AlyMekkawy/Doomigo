import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ApiInit } from "../../../lib/api.ts";
import { createProvidersHttpGateway } from "./provider.http-gateway.ts";

describe("createProvidersHttpGateway", () => {
  it("posts hotels to /hotels and maps the response", async () => {
    let path = "";
    let init: ApiInit | undefined;
    const gateway = createProvidersHttpGateway(async (p, i) => {
      path = p;
      init = i;
      return { id: "h1", name: "Nile Palace", address: "a", cityId: "cairo", countryCode: "EG", timeZone: "Africa/Cairo", checkInTime: "14:00", checkOutTime: "12:00", images: [{}, {}] } as never;
    });
    const body = new FormData();
    const hotel = await gateway.createHotel(body);
    assert.equal(path, "/hotels");
    assert.equal(init?.method, "POST");
    assert.equal(init?.body, body);
    assert.equal(hotel.imageCount, 2);
    assert.equal(hotel.starRating, null);
    assert.deepEqual(hotel.amenities, []);
  });

  it("posts airlines to /airlines and reports whether a logo was saved", async () => {
    let path = "";
    const gateway = createProvidersHttpGateway(async (p) => {
      path = p;
      return { id: "a1", name: "Doomigo Air", code: "ZZ", logo: { id: "l1" } } as never;
    });
    const airline = await gateway.createAirline(new FormData());
    assert.equal(path, "/airlines");
    assert.equal(airline.hasLogo, true);
    assert.equal(airline.description, null);
  });

  it("passes request errors through unchanged", async () => {
    const failure = Object.assign(new Error("taken"), { status: 409, code: "AIRLINE_CODE_TAKEN" });
    const gateway = createProvidersHttpGateway(async () => {
      throw failure;
    });
    await assert.rejects(() => gateway.createAirline(new FormData()), (err) => err === failure);
  });
});

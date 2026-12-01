import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mapStaffProfileDto } from "./staff-settings.mapper.ts";

describe("staff settings mapper", () => {
  it("maps UserProfileDto including nullable phone and currency", () => {
    const profile = mapStaffProfileDto({
      id: "u1",
      name: "Adam Airline",
      email: "airline.mod@doomigo.test",
      role: "AIRLINE_MODERATOR",
      phone: null,
      displayCurrency: "EGP",
    });

    assert.deepEqual(profile, {
      id: "u1",
      name: "Adam Airline",
      email: "airline.mod@doomigo.test",
      role: "AIRLINE_MODERATOR",
      phone: null,
      displayCurrency: "EGP",
    });
  });
});

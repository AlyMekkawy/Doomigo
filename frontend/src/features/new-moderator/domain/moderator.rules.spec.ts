import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildModeratorBody,
  emptyModeratorDraft,
  generateTemporaryPassword,
  mapModeratorError,
  providerTypeFor,
  validateModerator,
} from "./moderator.rules.ts";

const nile = { id: "h1", name: "Nile View Test Hotel", type: "hotel" as const };
const valid = { ...emptyModeratorDraft(), provider: nile, name: "Mona Adel", email: "mona@example.com", temporaryPassword: "Temp1234" };

describe("validateModerator", () => {
  it("requires provider, name, email and a strong password", () => {
    assert.deepEqual(Object.keys(validateModerator(emptyModeratorDraft())).sort(), ["email", "name", "provider", "temporaryPassword"]);
    assert.deepEqual(validateModerator(valid), {});
  });

  it("refuses a provider of the wrong type for the role", () => {
    assert.ok(validateModerator({ ...valid, role: "AIRLINE_MODERATOR" }).provider);
  });

  it("checks the password rule, the name length and the 72-byte limit", () => {
    assert.ok(validateModerator({ ...valid, temporaryPassword: "abcdefgh" }).temporaryPassword);
    assert.ok(validateModerator({ ...valid, temporaryPassword: "12345678" }).temporaryPassword);
    assert.ok(validateModerator({ ...valid, temporaryPassword: "a1" + "é".repeat(36) }).temporaryPassword);
    assert.ok(validateModerator({ ...valid, name: "x".repeat(101) }).name);
  });
});

describe("buildModeratorBody", () => {
  it("sends exactly the DTO fields, trimmed", () => {
    const body = buildModeratorBody({ ...valid, name: " Mona Adel ", email: " mona@example.com " });
    assert.deepEqual(body, { name: "Mona Adel", email: "mona@example.com", role: "HOTEL_MODERATOR", providerId: "h1", temporaryPassword: "Temp1234" });
  });
});

describe("generateTemporaryPassword", () => {
  it("always passes the password rule, even with an unlucky random source", () => {
    for (let seed = 0; seed < 200; seed++) {
      const pw = generateTemporaryPassword((n) => Uint32Array.from({ length: n }, (_, i) => (seed * 7919 + i * 104729) >>> 0));
      assert.equal(pw.length, 12);
      assert.match(pw, /^(?=.*[A-Za-z])(?=.*\d).{8,}$/);
      assert.doesNotMatch(pw, /[0O1lI]/);
    }
    // All-zero randomness would pick only "a": a digit must still be added.
    assert.match(generateTemporaryPassword((n) => new Uint32Array(n)), /\d/);
  });

  it("uses real randomness by default", () => {
    assert.notEqual(generateTemporaryPassword(), generateTemporaryPassword());
  });
});

describe("mapModeratorError", () => {
  it("puts a taken email and an inactive provider on their fields", () => {
    assert.ok(mapModeratorError({ status: 409, code: "EMAIL_TAKEN", message: "x" }, "HOTEL_MODERATOR").fields.email);
    const m = mapModeratorError({ status: 400, code: "VALIDATION_FAILED", message: "x", details: { providerId: ["not active"] } }, "AIRLINE_MODERATOR");
    assert.match(m.fields.provider ?? "", /airline/);
    assert.equal(m.formError, null);
  });

  it("flags 403 and falls back to the API message", () => {
    assert.equal(mapModeratorError({ status: 403, code: "FORBIDDEN", message: "x" }, "HOTEL_MODERATOR").forbidden, true);
    assert.equal(mapModeratorError({ status: 500, code: "INTERNAL", message: "Down" }, "HOTEL_MODERATOR").formError, "Down");
  });

  it("providerTypeFor follows the role", () => {
    assert.equal(providerTypeFor("HOTEL_MODERATOR"), "hotel");
    assert.equal(providerTypeFor("AIRLINE_MODERATOR"), "airline");
  });
});

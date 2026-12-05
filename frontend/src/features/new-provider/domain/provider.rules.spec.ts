import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildAirlineFormData,
  buildHotelFormData,
  emptyAirlineDraft,
  emptyHotelDraft,
  mapAirlineError,
  mapHotelError,
  normalizeProviderType,
  parseAmenities,
  validateAirline,
  validateHotel,
} from "./provider.rules.ts";

const cairo = { id: "cairo", name: "Cairo", countryCode: "EG" };

describe("normalizeProviderType", () => {
  it("defaults to hotel and accepts airline in any case", () => {
    assert.equal(normalizeProviderType(undefined), "hotel");
    assert.equal(normalizeProviderType("AIRLINE"), "airline");
    assert.equal(normalizeProviderType(["airline", "hotel"]), "airline");
    assert.equal(normalizeProviderType("train"), "hotel");
  });
});

describe("parseAmenities", () => {
  it("trims, lowercases, drops blanks and de-duplicates", () => {
    assert.deepEqual(parseAmenities(" WiFi, pool,, wifi ,Gym "), ["wifi", "pool", "gym"]);
    assert.deepEqual(parseAmenities("  "), []);
  });
});

describe("validateHotel", () => {
  it("requires name, address and city; times are prefilled", () => {
    assert.deepEqual(Object.keys(validateHotel(emptyHotelDraft())).sort(), ["address", "city", "name"]);
  });

  it("passes a complete draft and refuses a bad time", () => {
    const draft = { ...emptyHotelDraft(), name: "Nile Palace", address: "1 Corniche", city: cairo };
    assert.deepEqual(validateHotel(draft), {});
    assert.ok(validateHotel({ ...draft, checkInTime: "25:00" }).checkInTime);
  });
});

describe("validateAirline", () => {
  it("requires a 2-character alphanumeric code", () => {
    const draft = { ...emptyAirlineDraft(), name: "Doomigo Air" };
    assert.ok(validateAirline({ ...draft, code: "ABC" }).code);
    assert.ok(validateAirline({ ...draft, code: "M-" }).code);
    assert.equal(validateAirline({ ...draft, code: "m5" }).code, undefined);
  });

  it("limits the name to 100 and the description to 1000 characters", () => {
    const draft = { ...emptyAirlineDraft(), code: "MS" };
    assert.ok(validateAirline({ ...draft, name: "x".repeat(101) }).name);
    assert.ok(validateAirline({ ...draft, name: "Air", description: "x".repeat(1001) }).description);
  });
});

describe("form data", () => {
  it("hotel: sends required fields, amenities one per entry, and leaves empty optional ones out", () => {
    const body = buildHotelFormData({
      ...emptyHotelDraft(),
      name: " Nile Palace ",
      address: "1 Corniche",
      city: cairo,
      amenities: "wifi, Pool",
    });
    assert.equal(body.get("name"), "Nile Palace");
    assert.equal(body.get("cityId"), "cairo");
    assert.equal(body.get("checkInTime"), "14:00");
    assert.deepEqual(body.getAll("amenities"), ["wifi", "pool"]);
    assert.equal(body.has("starRating"), false);
    assert.equal(body.has("description"), false);
    assert.equal(body.has("timeZone"), false);
  });

  it("airline: uppercases the code and sends only known fields", () => {
    const body = buildAirlineFormData({ ...emptyAirlineDraft(), name: "Doomigo Air", code: " zz " });
    assert.equal(body.get("code"), "ZZ");
    assert.deepEqual([...body.keys()].sort(), ["code", "name"]);
  });
});

describe("error mapping", () => {
  it("puts a taken airline code on the code field", () => {
    const mapped = mapAirlineError({ status: 409, code: "AIRLINE_CODE_TAKEN", message: "taken" });
    assert.ok(mapped.fields.code);
    assert.equal(mapped.formError, null);
  });

  it("puts an unknown city or time zone on the city field", () => {
    const details = { cityId: ["City does not exist"] };
    assert.ok(mapHotelError({ status: 400, code: "VALIDATION_FAILED", message: "x", details }).fields.city);
    const tz = { timeZone: ["No time zone"] };
    assert.ok(mapHotelError({ status: 400, code: "VALIDATION_FAILED", message: "x", details: tz }).fields.city);
  });

  it("puts a too-large file on the upload field", () => {
    assert.ok(mapHotelError({ status: 413, code: "FILE_TOO_LARGE", message: "x" }).fields.photos);
    assert.ok(mapAirlineError({ status: 413, code: "FILE_TOO_LARGE", message: "x" }).fields.logo);
  });

  it("flags 403 and falls back to the API message otherwise", () => {
    assert.equal(mapHotelError({ status: 403, code: "FORBIDDEN", message: "x" }).forbidden, true);
    assert.equal(mapAirlineError({ status: 500, code: "INTERNAL", message: "Server down" }).formError, "Server down");
  });
});

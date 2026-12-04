import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_PHONE_COUNTRY,
  MAX_E164_DIGITS,
  OTHER_PHONE_COUNTRY,
  composeE164Phone,
  e164DigitCount,
  maxNationalDigitsForCountry,
  splitE164Phone,
} from "./phone.ts";

describe("phone helpers", () => {
  it("defaults empty numbers to EG and splits known E.164 prefixes by longest match", () => {
    assert.deepEqual(splitE164Phone(null), {
      countryIso: DEFAULT_PHONE_COUNTRY,
      nationalNumber: "",
    });
    assert.deepEqual(splitE164Phone("+201001234567"), {
      countryIso: "EG",
      nationalNumber: "1001234567",
    });
    assert.deepEqual(splitE164Phone("+971501234567"), {
      countryIso: "AE",
      nationalNumber: "501234567",
    });
    assert.deepEqual(splitE164Phone("+254712345678"), {
      countryIso: OTHER_PHONE_COUNTRY,
      nationalNumber: "254712345678",
    });
    // +1 is one entry, so a Canadian number reloads as what was picked.
    assert.equal(splitE164Phone("+14165551234").countryIso, "US");
  });

  it("keeps Italy's leading 0, which is part of the number internationally", () => {
    assert.deepEqual(splitE164Phone("+390612345678"), { countryIso: "IT", nationalNumber: "0612345678" });
    assert.equal(composeE164Phone("IT", "06 1234 5678"), "+390612345678");
    assert.equal(composeE164Phone("IT", splitE164Phone("+390612345678").nationalNumber), "+390612345678");
  });

  it("drops a trunk 0 typed after a known code, so one number has one stored form", () => {
    assert.equal(composeE164Phone("EG", "+44 (0) 20 7946 0958"), "+442079460958");
    assert.equal(composeE164Phone("GB", "020 7946 0958"), "+442079460958");
    assert.equal(composeE164Phone("EG", "+39 06 1234 5678"), "+390612345678");
  });

  it("round-trips an Other number through split and compose", () => {
    const { countryIso, nationalNumber } = splitE164Phone("+254712345678");
    assert.equal(composeE164Phone(countryIso, nationalNumber), "+254712345678");
  });

  it("composes E.164 numbers, stripping formatting and leading trunk zeroes", () => {
    assert.equal(composeE164Phone("EG", ""), "");
    assert.equal(composeE164Phone("EG", "0100 123 4567"), "+201001234567");
    assert.equal(composeE164Phone("GB", "07700-900123"), "+447700900123");
    assert.equal(composeE164Phone("EG", "+447700900123"), "+447700900123");
    assert.equal(composeE164Phone(OTHER_PHONE_COUNTRY, "254712345678"), "+254712345678");
  });

  it("computes remaining national digit capacity under the 15-digit E.164 limit", () => {
    assert.equal(maxNationalDigitsForCountry("EG"), MAX_E164_DIGITS - 2);
    assert.equal(maxNationalDigitsForCountry("AE"), MAX_E164_DIGITS - 3);
    assert.equal(maxNationalDigitsForCountry("US"), MAX_E164_DIGITS - 1);
    assert.equal(e164DigitCount("+201001234567"), 12);
  });
});

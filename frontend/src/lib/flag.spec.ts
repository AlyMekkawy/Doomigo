import assert from "node:assert/strict";
import { test } from "node:test";
import { flagEmoji } from "./flag.ts";

test("flagEmoji turns a country code into its flag", () => {
  assert.equal(flagEmoji("EG"), "🇪🇬");
  assert.equal(flagEmoji("fr"), "🇫🇷");
});

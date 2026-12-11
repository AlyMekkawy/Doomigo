import assert from "node:assert/strict";
import { test } from "node:test";
import { moveItem } from "./move.ts";

test("moveItem moves one item and keeps the rest in order", () => {
  assert.deepEqual(moveItem(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
  assert.deepEqual(moveItem(["a", "b", "c"], 0, 1), ["b", "a", "c"]);
  assert.deepEqual(moveItem(["a", "b"], 0, 5), ["a", "b"]);
});

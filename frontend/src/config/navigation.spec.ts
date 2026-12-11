import assert from "node:assert/strict";
import { test } from "node:test";
import { staffDestination } from "./navigation.ts";

test("staffDestination sends staff from traveler areas to their management equivalent", () => {
  assert.equal(staffDestination("/"), "/manage");
  assert.equal(staffDestination("/notifications"), "/manage/notifications");
  assert.equal(staffDestination("/account/settings"), "/manage/settings");
  assert.equal(staffDestination("/trips/abc/edit"), "/manage");
  assert.equal(staffDestination("/bookings/flight/abc"), "/manage");
  assert.equal(staffDestination("/stories/abc/edit"), "/manage");
});

test("staffDestination leaves public pages open", () => {
  for (const path of ["/flights", "/hotels/abc", "/stories", "/stories/abc", "/itineraries/abc", "/authors/abc"]) {
    assert.equal(staffDestination(path), null, path);
  }
});

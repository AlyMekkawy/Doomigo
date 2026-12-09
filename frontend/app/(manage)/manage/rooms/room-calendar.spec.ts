import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { availabilityRequest, calendarTabStop, cellLabel, cellsFor, countNights, datesIn, extendSelection, nextSelection, nightsText, rangeOf, readRoomsQuery, roomsHref, runAround, type RoomRow, type RoomsQuery } from "./room-calendar.ts";

const room: RoomRow = {
  roomId: "r1",
  roomNumber: "101",
  roomType: "DOUBLE",
  nights: [
    { localDate: "2099-03-01", status: "AVAILABLE", reservationReference: null, blockedReason: null },
    { localDate: "2099-03-02", status: "AVAILABLE", reservationReference: null, blockedReason: null },
    { localDate: "2099-03-03", status: "BOOKED", reservationReference: "DGH4F2", blockedReason: null },
    { localDate: "2099-03-04", status: "BOOKED", reservationReference: "DGH4F2", blockedReason: null },
    { localDate: "2099-03-05", status: "BOOKED", reservationReference: null, blockedReason: null },
    { localDate: "2099-03-06", status: "BLOCKED", reservationReference: null, blockedReason: "Paint" },
    { localDate: "2099-03-08", status: "AVAILABLE", reservationReference: null, blockedReason: null },
  ],
};
const dates = datesIn("2099-03-01", "2099-03-09");
const cells = cellsFor(room, dates);

describe("room calendar", () => {
  it("invalidates availability for another hotel, range, filter, page or refresh, while sharing it across views", () => {
    const query: RoomsQuery = { view: "calendar", page: 1 };
    const original = availabilityRequest("h1", query, "2099-03-01", 0);
    for (const request of [
      availabilityRequest("h2", query, "2099-03-01", 0),
      availabilityRequest("h1", query, "2099-03-15", 0),
      availabilityRequest("h1", { ...query, from: "2099-03-02", to: "2099-03-09" }, "2099-03-01", 0),
      availabilityRequest("h1", { ...query, type: "SUITE" }, "2099-03-01", 0),
      availabilityRequest("h1", { ...query, page: 2 }, "2099-03-01", 0),
      availabilityRequest("h1", query, "2099-03-01", 1),
    ]) assert.notEqual(request, original);
    assert.equal(availabilityRequest("h1", { ...query, view: "list" }, "2099-03-01", 0), original);
  });

  it("keeps exactly one rendered Tab stop when dates or rooms change", () => {
    const nextDates = datesIn("2099-03-15", "2099-03-28");
    const rooms = [room, { ...room, roomId: "r2" }];
    const keys = rooms.flatMap(({ roomId }) => [`${roomId}:room`, ...nextDates.map((date) => `${roomId}:${date}`)]);
    for (const active of [null, "r1:2099-03-01", "removed:room", "r2:2099-03-20", "r2:room"]) {
      const tabStop = calendarTabStop(rooms, nextDates, active);
      assert.equal(keys.filter((key) => key === tabStop).length, 1);
    }
    assert.equal(calendarTabStop(rooms, nextDates, "r1:2099-03-01"), "r1:room");
    assert.equal(calendarTabStop(rooms, nextDates, "r2:2099-03-20"), "r2:2099-03-20");
    assert.equal(calendarTabStop(rooms, nextDates, "r2:room"), "r2:room");
    assert.equal(calendarTabStop([], nextDates, "r1:room"), null);
  });

  it("reads and writes the URL, dropping what the API would refuse", () => {
    assert.deepEqual(readRoomsQuery({ view: "list", from: "2099-03-01", to: "2099-03-10", type: " SUITE ", page: "2" }), {
      view: "list", from: "2099-03-01", to: "2099-03-10", type: "SUITE", page: 2,
    });
    // To before from, a span past the cap and a bad date are dropped.
    assert.equal(readRoomsQuery({ from: "2099-03-10", to: "2099-03-01" }).to, undefined);
    assert.equal(readRoomsQuery({ from: "2099-01-01", to: "2099-12-31" }).to, undefined);
    assert.equal(readRoomsQuery({ from: "2099-02-30" }).from, undefined);
    assert.equal(roomsHref({ view: "calendar", page: 1 }), "/manage/rooms");
    assert.equal(roomsHref({ view: "list", type: "Twin room", page: 3 }), "/manage/rooms?view=list&type=Twin+room&page=3");
    assert.deepEqual(rangeOf({}, "2099-12-25"), { start: "2099-12-25", end: "2100-01-07" });
  });

  it("tells the kinds apart and joins nights of one booking, hold or block into runs", () => {
    assert.deepEqual(cells.map((c) => c.kind), ["open", "open", "booked", "booked", "held", "blocked", "none", "open", "none"]);
    assert.deepEqual(runAround(cells, 3), { start: "2099-03-03", end: "2099-03-04", nights: 2 });
    assert.equal(cells[2].runStart && !cells[2].runEnd, true);
    assert.deepEqual(countNights(cells), { open: 3, taken: 3, blocked: 1 });
    assert.equal(cellLabel("101", cells[2], false, false), "Room 101, Tue 3 March, booked DGH4F2, view booking details");
    assert.equal(cellLabel("101", cells[0], false, true), "Room 101, Sun 1 March, open for booking, selected");
  });

  it("grows a selection within one stretch and preserves it across incompatible nights", () => {
    const one = nextSelection(null, "r1", cells, "2099-03-01");
    assert.deepEqual(one, { roomId: "r1", kind: "open", start: "2099-03-01", end: "2099-03-01" });
    const two = nextSelection(one, "r1", cells, "2099-03-02");
    assert.deepEqual(two, { roomId: "r1", kind: "open", start: "2099-03-01", end: "2099-03-02" });
    // Crossing a booking or changing kind in the same room never silently replaces the range.
    assert.equal(nextSelection(two, "r1", cells, "2099-03-08"), two);
    assert.equal(nextSelection(two, "r1", cells, "2099-03-07"), two);
    assert.equal(nextSelection(two, "r1", cells, "2099-03-06"), two);
    // Another room starts over; a click inside clears; a booked night changes nothing.
    assert.equal(nextSelection(two, "r2", cells, "2099-03-01")?.roomId, "r2");
    assert.equal(nextSelection(two, "r1", cells, "2099-03-02"), null);
    assert.equal(nextSelection(two, "r1", cells, "2099-03-03"), two);
    // Clearing deliberately allows a different kind, and backwards growth works too.
    assert.equal(nextSelection(null, "r1", cells, "2099-03-07")?.kind, "none");
    assert.deepEqual(nextSelection(nextSelection(null, "r1", cells, "2099-03-02"), "r1", cells, "2099-03-01"), two);
  });

  it("extends by keyboard over nights of one kind only, and names the nights", () => {
    const one = extendSelection(null, "r1", cells, "2099-03-01", "2099-03-02");
    assert.deepEqual(one, { roomId: "r1", kind: "open", start: "2099-03-01", end: "2099-03-02" });
    // Back inside keeps it; into a booking keeps it too.
    assert.equal(extendSelection(one, "r1", cells, "2099-03-02", "2099-03-01"), one);
    assert.equal(extendSelection(one, "r1", cells, "2099-03-02", "2099-03-03"), one);
    assert.equal(nightsText("2099-03-01", "2099-03-01"), "1 night: Sun 1 Mar 2099");
    assert.equal(nightsText("2099-03-01", "2099-03-04"), "4 nights: Sun 1 Mar 2099 to Wed 4 Mar 2099");
  });
});

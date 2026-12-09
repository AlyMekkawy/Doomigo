import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aisleAfter, initials, nextWithoutSeat, partySeats, seatExists, seatLabel, seatSide, type SeatsView } from "./seat-map.ts";

const cabin = { id: "c", cabinClass: "ECONOMY", capacity: 140, seatLetters: "ABCDEF", rowCount: 24 };

describe("seat map", () => {
  it("cuts the last row short at capacity", () => {
    // 140 seats = 23 full rows of 6 (138) + 2: row 24 holds only A and B.
    assert.equal(seatExists(cabin, 23, 5), true);
    assert.equal(seatExists(cabin, 24, 1), true);
    assert.equal(seatExists(cabin, 24, 2), false);
    assert.equal(seatExists(cabin, 25, 0), false);
    assert.equal(seatExists(cabin, 0, 0), false);
  });

  it("puts the aisle in the middle and names each side", () => {
    assert.equal(aisleAfter("ABCDEF"), 2);
    assert.equal(aisleAfter("ABCD"), 1);
    assert.deepEqual([..."ABCDEF"].map((_, i) => seatSide("ABCDEF", i)), ["window", "middle", "aisle", "aisle", "middle", "window"]);
    assert.deepEqual([..."ABCD"].map((_, i) => seatSide("ABCD", i)), ["window", "aisle", "aisle", "window"]);
  });

  it("labels every seat for screen readers", () => {
    assert.equal(seatLabel("14A", "window", null, false), "Seat 14A, window, free");
    assert.equal(seatLabel("14B", "middle", null, true), "Seat 14B, middle, taken");
    assert.equal(seatLabel("14C", "aisle", "Nour Hassan", true), "Seat 14C, aisle, Nour Hassan");
  });

  it("makes initials from first and last names", () => {
    assert.equal(initials("Nour Hassan"), "NH");
    assert.equal(initials("  laila  el sayed "), "LS");
    assert.equal(initials("Cher"), "CH");
  });
});

describe("party", () => {
  const view: SeatsView = {
    bookingId: "b",
    status: "PENDING_PAYMENT",
    segments: [],
    passengers: [
      { id: "1", fullName: "A A", passengerType: "ADULT", seats: [{ direction: "OUTBOUND", seat: "3A" }] },
      { id: "2", fullName: "B B", passengerType: "INFANT", seats: [] },
      { id: "3", fullName: "C C", passengerType: "CHILD", seats: [] },
      { id: "4", fullName: "D D", passengerType: "ADULT", seats: [{ direction: "RETURN", seat: "9F" }] },
    ],
  };

  it("maps this booking's seats per flight", () => {
    assert.equal(partySeats(view, "OUTBOUND").get("3A")?.id, "1");
    assert.equal(partySeats(view, "RETURN").get("9F")?.id, "4");
    assert.equal(partySeats(view, "OUTBOUND").size, 1);
  });

  it("moves on to the next seated passenger without a seat, skipping infants, wrapping round", () => {
    assert.equal(nextWithoutSeat(view, "OUTBOUND", "1"), "3");
    assert.equal(nextWithoutSeat(view, "OUTBOUND", "3"), "4");
    assert.equal(nextWithoutSeat(view, "RETURN", "4"), "1");
  });

  it("returns null once everyone has a seat", () => {
    const full = { ...view, passengers: view.passengers.filter((p) => p.id === "1") };
    assert.equal(nextWithoutSeat(full, "OUTBOUND", "1"), null);
  });
});

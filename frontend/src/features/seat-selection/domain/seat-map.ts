/* T-02 · Seat selection (FLT-28). Types mirror BookingSeatsView (GET/PATCH /api/flight-bookings/:id/seats);
   the map itself is generated here, as the API says: rows 1..rowCount of seatLetters, the first
   `capacity` seats exist (the last row may be partial). */

export type Direction = "OUTBOUND" | "RETURN";
export type PassengerType = "ADULT" | "CHILD" | "INFANT";

export type SeatCabin = { id: string; cabinClass: string; capacity: number; seatLetters: string; rowCount: number };

export type SeatsView = {
  bookingId: string;
  status: "PENDING_PAYMENT" | "CONFIRMED" | "COMPLETED" | "CANCELLED" | "EXPIRED";
  segments: { direction: Direction; flightId: string; flightNumber: string; cabin: SeatCabin; takenSeats: string[] }[];
  passengers: { id: string; fullName: string; passengerType: PassengerType; seats: { direction: Direction; seat: string }[] }[];
};

export type SeatSide = "window" | "middle" | "aisle";

/** Index after which the aisle runs: between C and D in ABCDEF, between B and C in ABCD. */
export const aisleAfter = (letters: string) => Math.ceil(letters.length / 2) - 1;

/** Does seat `row` + `letter` exist? Seats are numbered row by row, so only the last row can be short. */
export function seatExists(cabin: SeatCabin, row: number, letterIndex: number): boolean {
  return row >= 1 && row <= cabin.rowCount && (row - 1) * cabin.seatLetters.length + letterIndex < cabin.capacity;
}

export function seatSide(letters: string, letterIndex: number): SeatSide {
  if (letterIndex === 0 || letterIndex === letters.length - 1) return "window";
  const aisle = aisleAfter(letters);
  return letterIndex === aisle || letterIndex === aisle + 1 ? "aisle" : "middle";
}

/** "Nour Hassan" → "NH"; one name → its first two letters. */
export function initials(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

/** The passenger's seat on one flight, or null. */
export const seatOf = (p: SeatsView["passengers"][number], direction: Direction) => p.seats.find((s) => s.direction === direction)?.seat ?? null;

/** Seat → passenger for one flight: this booking's own seats. */
export function partySeats(view: SeatsView, direction: Direction): Map<string, SeatsView["passengers"][number]> {
  const owners = new Map<string, SeatsView["passengers"][number]>();
  for (const p of view.passengers) {
    const seat = seatOf(p, direction);
    if (seat) owners.set(seat, p);
  }
  return owners;
}

/** Infants travel on a lap and never get a seat. */
export const seated = (view: SeatsView) => view.passengers.filter((p) => p.passengerType !== "INFANT");

/** After `currentId` gets a seat: the next seated passenger, in list order, still without one on this flight. */
export function nextWithoutSeat(view: SeatsView, direction: Direction, currentId: string): string | null {
  const list = seated(view);
  const start = list.findIndex((p) => p.id === currentId);
  for (let i = 1; i <= list.length; i++) {
    const p = list[(start + i) % list.length];
    if (p.id !== currentId && !seatOf(p, direction)) return p.id;
  }
  return null;
}

/** "Seat 14A, window, free" / "…, taken" / "…, Nour Hassan". */
export function seatLabel(seat: string, side: SeatSide, owner: string | null, taken: boolean): string {
  return `Seat ${seat}, ${side}, ${owner ?? (taken ? "taken" : "free")}`;
}

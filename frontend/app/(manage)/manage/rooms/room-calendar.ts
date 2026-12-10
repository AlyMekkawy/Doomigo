/** Pure helpers for M-15 · Rooms and availability: the URL, the nights shown, cell runs and night selection. */

import { isCalendarDate } from "../reservations/reservations-query.ts";

/** One night of GET /api/hotels/:id/availability (HotelAvailabilityView in hotel-bookings.service.ts). */
export type NightView = {
  localDate: string;
  status: "AVAILABLE" | "BOOKED" | "BLOCKED";
  /** Set once the reservation is confirmed; null while its payment is pending (a held night). */
  reservationReference: string | null;
  blockedReason: string | null;
};
export type RoomRow = { roomId: string; roomNumber: string; roomType: string; nights: NightView[] };
export type AvailabilityView = {
  startDate: string;
  endDate: string;
  page: number;
  limit: number;
  total: number;
  /** Every type of the hotel's active rooms, for the type filter. */
  roomTypes: string[];
  items: RoomRow[];
};

/** GEN-05: ten rooms a page. */
export const PAGE_SIZE = 10;
/** Two weeks a screen, as the previous and next buttons step. */
export const SPAN_NIGHTS = 14;
// shortcut: the API allows 366 nights, but a wider grid is unreadable; raise it if moderators ask.
export const MAX_SPAN_NIGHTS = 62;

export type RoomsView = "calendar" | "list";
export type RoomsQuery = { view: RoomsView; from?: string; to?: string; type?: string; page: number };

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const nightsBetween = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;

/** Reads the URL. A value the API would reject is dropped, so a hand-edited link still opens. */
export function readRoomsQuery(params: Params): RoomsQuery {
  const date = (key: string) => {
    const text = first(params[key])?.trim();
    return text && isCalendarDate(text) ? text : undefined;
  };
  const from = date("from");
  let to = date("to");
  if (to && (!from || to < from || nightsBetween(from, to) > MAX_SPAN_NIGHTS)) to = undefined;
  const type = first(params.type)?.trim().slice(0, 100);
  const page = Number.parseInt(first(params.page) ?? "", 10);
  return {
    view: first(params.view) === "list" ? "list" : "calendar",
    from,
    to,
    type: type || undefined,
    page: page > 1 && Number.isSafeInteger(page * PAGE_SIZE) ? page : 1,
  };
}

export function roomsHref({ view, from, to, type, page }: RoomsQuery): string {
  const params = new URLSearchParams();
  if (view === "list") params.set("view", "list");
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (type) params.set("type", type);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/manage/rooms?${search}` : "/manage/rooms";
}

/** The nights the grid shows: from (default today) to `to` (default two weeks on), both included. */
export function rangeOf(query: Pick<RoomsQuery, "from" | "to">, today: string): { start: string; end: string } {
  const start = query.from ?? today;
  return { start, end: query.to ?? addDays(start, SPAN_NIGHTS - 1) };
}

/** A refresh must invalidate the previous answer even when its URL hasn't changed. */
export function availabilityRequest(hotelId: string, query: RoomsQuery, today: string, attempt: number): string {
  return JSON.stringify([hotelId, rangeOf(query, today), query.type, query.page, attempt]);
}

/** Keep the grid's one Tab stop on a cell that is actually rendered. */
export function calendarTabStop(rooms: RoomRow[], dates: string[], active: string | null): string | null {
  const exists = rooms.some((room) => active === `${room.roomId}:room` || dates.some((date) => active === `${room.roomId}:${date}`));
  return exists ? active : rooms[0] ? `${rooms[0].roomId}:room` : null;
}

export function datesIn(start: string, end: string): string[] {
  const out: string[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) out.push(date);
  return out;
}

export type CellKind = "open" | "booked" | "held" | "blocked" | "none";
export type Cell = {
  date: string;
  kind: CellKind;
  reference: string | null;
  reason: string | null;
  /** The first and last night of a run of the same booking, hold or block, for its rounded ends and label. */
  runStart: boolean;
  runEnd: boolean;
};

const kindOf = (night: NightView | undefined): CellKind =>
  !night ? "none" : night.status === "AVAILABLE" ? "open" : night.status === "BLOCKED" ? "blocked" : night.reservationReference ? "booked" : "held";

/** One cell per date. Nights next to each other join a run when they share the kind and the reference or reason. */
export function cellsFor(room: RoomRow, dates: string[]): Cell[] {
  const byDate = new Map(room.nights.map((night) => [night.localDate, night]));
  const cells = dates.map((date) => {
    const night = byDate.get(date);
    return { date, kind: kindOf(night), reference: night?.reservationReference ?? null, reason: night?.blockedReason ?? null, runStart: true, runEnd: true };
  });
  for (let i = 1; i < cells.length; i += 1) {
    const [a, b] = [cells[i - 1], cells[i]];
    if (a.kind === b.kind && a.reference === b.reference && a.reason === b.reason) {
      a.runEnd = false;
      b.runStart = false;
    }
  }
  return cells;
}

/** The run (both ends) that contains the cell at `index`. */
export function runAround(cells: Cell[], index: number): { start: string; end: string; nights: number } {
  let [lo, hi] = [index, index];
  while (!cells[lo].runStart) lo -= 1;
  while (!cells[hi].runEnd) hi += 1;
  return { start: cells[lo].date, end: cells[hi].date, nights: hi - lo + 1 };
}

/** Nights picked in one room: all open (to block) or all without availability (to open for booking). */
export type Selection = { roomId: string; kind: "open" | "none"; start: string; end: string };

/**
 * A click on an open or empty night from today on. Clicking a night of the same room and kind grows
 * the selection to it, if every night between is the same kind; a click inside the selection clears it;
 * an incompatible stretch preserves the selection; another room starts over. Works by mouse, touch and keyboard.
 */
export function nextSelection(current: Selection | null, roomId: string, cells: Cell[], date: string): Selection | null {
  const cell = cells.find((c) => c.date === date);
  if (!cell || (cell.kind !== "open" && cell.kind !== "none")) return current;
  const kind = cell.kind;
  if (current && current.roomId === roomId) {
    if (current.kind !== kind) return current;
    if (date >= current.start && date <= current.end) return null;
    const start = date < current.start ? date : current.start;
    const end = date > current.end ? date : current.end;
    if (cells.every((c) => c.date < start || c.date > end || c.kind === kind)) return { roomId, kind, start, end };
    return current;
  }
  return { roomId, kind, start: date, end: date };
}

/**
 * Shift+arrow from night `from` to night `to` in one room: grows the selection that holds `from`
 * (or starts one there) to cover `to`, if every night between is the same kind. A move back inside
 * the selection leaves it as it is.
 */
export function extendSelection(current: Selection | null, roomId: string, cells: Cell[], from: string, to: string): Selection | null {
  const holds = current && current.roomId === roomId && from >= current.start && from <= current.end;
  const base = holds ? current : nextSelection(null, roomId, cells, from);
  if (!base || (to >= base.start && to <= base.end)) return base ?? current;
  const grown = nextSelection(base, roomId, cells, to);
  return grown && grown.start <= base.start && grown.end >= base.end ? grown : base;
}

const SHORT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const short = (date: string) => SHORT.format(new Date(`${date}T00:00:00Z`)).replace(",", "");
/**
 * The nights themselves, so a range never reads as check-in to check-out (as on Reservations):
 * "1 night: Tue 15 Dec 2026", "4 nights: Tue 15 Dec 2026 to Fri 18 Dec 2026".
 */
export function nightsText(start: string, end: string): string {
  const n = nightsBetween(start, end);
  return n === 1 ? `1 night: ${short(start)}` : `${n} nights: ${short(start)} to ${short(end)}`;
}

const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
/** "Tue 2 March". */
export const nightLabel = (date: string) => DAY.format(new Date(`${date}T00:00:00Z`)).replace(",", "");

/** The text a screen reader hears for a cell, as the comp: "Room 101, Tue 2 March, booked DGH4F2". */
export function cellLabel(roomNumber: string, cell: Cell, past: boolean, selected: boolean): string {
  const state = {
    open: "open for booking",
    booked: `booked ${cell.reference}, view booking details`,
    held: "held, payment pending",
    blocked: cell.reason ? `blocked: ${cell.reason}` : "blocked",
    none: "not bookable",
  }[cell.kind];
  const extra = past && cell.kind !== "booked" ? ", past" : selected ? ", selected" : "";
  return `Room ${roomNumber}, ${nightLabel(cell.date)}, ${state}${extra}`;
}

// The comp tints Friday to Sunday nights.
export const isWeekend = (date: string) => [5, 6, 0].includes(new Date(`${date}T00:00:00Z`).getUTCDay());

/** Room-list counts for the nights shown. */
export function countNights(cells: Cell[]) {
  const count = (kind: CellKind) => cells.filter((c) => c.kind === kind).length;
  return { open: count("open"), taken: count("booked") + count("held"), blocked: count("blocked") };
}

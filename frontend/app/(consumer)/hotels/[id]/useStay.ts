import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import {
  dateErrorsFrom,
  isStayRange,
  MAX_PAGE_LIMIT,
  MAX_ROOMS,
  nightsBetween,
  searchGuests,
  spreadAdults,
  stayHref,
  today,
  type DateErrors,
  type Dates,
  type Hotel,
  type Page,
  type Pick,
  type Room,
  type StayQuery,
} from "./stay";

/** A chosen room with its guests. `edited`: the guest counts are the user's (or came from the URL), so a re-spread leaves them alone. */
export type Selected = { room: Room; adults: number; childAges: (number | null)[]; edited: boolean };

export type RoomsView =
  | { kind: "noDates" }
  | { kind: "loading"; slow: boolean }
  | { kind: "error" }
  | { kind: "ready"; rooms: Room[] };

/** A chosen room as the user left it. It is matched to the free rooms of the current dates on every render. */
type Chosen = Pick & { edited: boolean };
type Query = { dates: Dates; reload: number };
type Result = { key: string; rooms?: Room[]; failed?: boolean };

const keyOf = (q: Query) => `${q.dates.start}|${q.dates.end}|${q.reload}`;

/** A chosen room's counts trimmed to what the room holds now, and never left empty. */
function toSelected(room: Room, pick: Chosen): Selected {
  const adults = Math.min(pick.childAges.length ? pick.adults : Math.max(1, pick.adults), room.maxOccupancy);
  return { room, adults, childAges: pick.childAges.slice(0, room.maxOccupancy - adults), edited: pick.edited };
}

const guestCount = (list: { adults: number; childAges: unknown[] }[]) => list.reduce((n, s) => n + s.adults + s.childAges.length, 0);

function without(errors: Record<string, string>, roomId: string) {
  const next = { ...errors };
  delete next[roomId];
  return next;
}

const roomsPath = (hotelId: string) => `/hotels/${hotelId}/rooms/available`;

/** Every free room for the dates, 100 per read: rooms are grouped by type, so the page needs them all. */
async function allFreeRooms(hotelId: string, dates: Dates): Promise<Room[]> {
  const rooms: Room[] = [];
  for (let page = 1; ; page++) {
    const next = await api<Page<Room>>(roomsPath(hotelId), { query: { checkInDate: dates.start, checkOutDate: dates.end, page, limit: MAX_PAGE_LIMIT } });
    rooms.push(...next.items);
    if (next.items.length < MAX_PAGE_LIMIT || rooms.length >= next.total) return rooms;
  }
}

/**
 * C-05 · The stay on this page: dates, party size, every free room for the dates, and the chosen rooms
 * with their guests. Chosen rooms are kept while the dates change: once new dates load, the ones still
 * free stay chosen (at the new price) and the rest are reported. The URL follows every change through
 * history.replaceState, so a reload, a shared link or the sign-in return shows the same stay.
 */
export function useStay(hotel: Hotel, initial: StayQuery, initialDateErrors: DateErrors) {
  const router = useRouter();
  const firstRooms = hotel.availableRooms;
  const firstDates = { start: initial.checkInDate ?? "", end: initial.checkOutDate ?? "" };
  const firstQuery: Query | null = firstRooms ? { dates: firstDates, reload: 0 } : null;
  // The server page asks for 100 rooms; a bigger hotel loads the rest on the client.
  const firstComplete = firstQuery && firstRooms && firstRooms.items.length >= firstRooms.total;

  const [draft, setDraft] = useState<Dates>(firstDates);
  const [dateErrors, setDateErrors] = useState<DateErrors>(initialDateErrors);
  const [guestsParam, setGuestsParam] = useState(initial.guests);
  const [query, setQuery] = useState<Query | null>(firstQuery);
  const [result, setResult] = useState<Result | null>(firstComplete ? { key: keyOf(firstQuery), rooms: firstRooms.items } : null);
  const [slowKey, setSlowKey] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Chosen[]>(() => initial.picks.map((pick) => ({ ...pick, edited: true })));
  /** Per room: the API's message for it (400 `rooms.N`). */
  const [roomErrors, setRoomErrors] = useState<Record<string, string>>({});
  /** After a Reserve with a child's age missing: show "Choose this child's age" on each empty one. */
  const [checkAges, setCheckAges] = useState(false);
  /** Counts the user's own changes, so a Reserve message about an older stay steps aside. */
  const [edits, setEdits] = useState(0);

  const guests = searchGuests(guestsParam);
  const committed = query?.dates ?? null;
  const key = query ? keyOf(query) : null;
  const needsFetch = key !== null && result?.key !== key;
  const current = result && result.key === key ? result : null;

  // ---------- Every free room for the stay ----------
  useEffect(() => {
    if (!query || !key || !needsFetch) return;
    let live = true;
    const slow = setTimeout(() => live && setSlowKey(key), 300); // 07-motion: nothing under 300ms
    allFreeRooms(hotel.id, query.dates)
      .then((rooms) => {
        if (live) setResult({ key, rooms });
      })
      .catch((err: unknown) => {
        if (!live) return;
        if (err instanceof ApiError && err.status === 404) return router.refresh(); // deactivated meanwhile: not-found.tsx
        if (err instanceof ApiError && err.code === "VALIDATION_FAILED") {
          setDateErrors(dateErrorsFrom(fieldErrors(err), query.dates));
          return setQuery(null);
        }
        setResult({ key, failed: true });
      });
    return () => {
      live = false;
      clearTimeout(slow);
    };
  }, [hotel.id, key, needsFetch, query, router]);

  // ---------- The chosen rooms, matched to the free rooms of these dates ----------
  const free = current?.rooms ? new Map(current.rooms.map((room) => [room.id, room])) : null;
  const selection: Selected[] = free ? chosen.flatMap((pick) => (free.has(pick.roomId) ? [toSelected(free.get(pick.roomId)!, pick)] : [])) : [];
  const goneCount = free ? chosen.length - selection.length : 0;
  // Rooms are loading for these dates: Reserve waits for them (ReserveAction).
  const unresolvedCount = query && !current ? chosen.length : 0;
  const notice = goneCount
    ? goneCount === 1
      ? "1 room you chose isn't free for these dates, so we took it out."
      : `${goneCount} rooms you chose aren't free for these dates, so we took them out.`
    : null;

  /** The rooms as shown: rooms that aren't free for these dates drop out once the user changes something. */
  const shown = (): Chosen[] => (free ? selection.map((s) => ({ roomId: s.room.id, adults: s.adults, childAges: s.childAges, edited: s.edited })) : chosen);

  // ---------- The URL ----------
  const picks: Pick[] = shown().map(({ roomId, adults, childAges }) => ({ roomId, adults, childAges }));
  const href = stayHref(hotel.id, { dates: committed, guests: guestsParam, rooms: initial.rooms, picks });
  useEffect(() => {
    if (window.location.pathname + window.location.search !== href) window.history.replaceState(null, "", href + window.location.hash);
  }, [href]);

  // ---------- Changes ----------
  const touch = () => setEdits((n) => n + 1);

  /** New dates load the free rooms once they make a stay. The chosen rooms wait, and Reserve with them. */
  function changeDates(next: Dates) {
    touch();
    setDraft(next);
    const errors: DateErrors = {};
    if (/^\d{4}-\d{2}-\d{2}$/.test(next.start) && next.start < today()) errors.start = "Choose today or a later date";
    if (next.start && next.end && next.end <= next.start) errors.end = "Choose a check-out date after check-in";
    setDateErrors(errors);
    if (committed && next.start === committed.start && next.end === committed.end) return;
    setChosen(shown());
    setQuery(isStayRange(next) ? { dates: next, reload: 0 } : null);
  }

  const retry = () => setQuery((q) => (q ? { ...q, reload: q.reload + 1 } : q));

  /** The party size: rooms whose guests the user hasn't set share it again. */
  function changeGuests(count: number) {
    touch();
    setGuestsParam(String(count));
    if (!free) return;
    const list = shown();
    const placed = guestCount(list.filter((c) => c.edited));
    const counts = spreadAdults(Math.max(0, count - placed), list.filter((c) => !c.edited).map((c) => free.get(c.roomId)?.maxOccupancy ?? 1));
    let next = 0;
    setChosen(list.map((c) => (c.edited ? c : { ...c, adults: counts[next++], childAges: [] })));
  }

  /**
   * How many rooms of one type (a group of identical rooms). More: the group's next free rooms, each
   * with the party's guests not placed yet (at least one adult). Fewer: the last chosen ones go. Rooms
   * already chosen keep their guests either way.
   */
  function setGroupCount(group: Room[], count: number) {
    touch();
    const list = shown();
    const ids = new Set(group.map((room) => room.id));
    const inGroup = list.filter((c) => ids.has(c.roomId));
    if (count < inGroup.length) {
      const drop = new Set(inGroup.slice(count).map((c) => c.roomId));
      setRoomErrors((errors) => [...drop].reduce(without, errors));
      return setChosen(list.filter((c) => !drop.has(c.roomId)));
    }
    const next = [...list];
    for (const room of group.filter((r) => !list.some((c) => c.roomId === r.id)).slice(0, count - inGroup.length)) {
      if (next.length >= MAX_ROOMS) break;
      next.push({ roomId: room.id, adults: Math.min(room.maxOccupancy, Math.max(1, guests - guestCount(next))), childAges: [], edited: false });
    }
    setChosen(next);
  }

  function updateGuests(roomId: string, adults: number, childAges: (number | null)[]) {
    touch();
    setChosen(shown().map((c) => (c.roomId === roomId ? { ...c, adults, childAges, edited: true } : c)));
    setRoomErrors((errors) => without(errors, roomId));
  }

  /**
   * After 409 ROOMS_UNAVAILABLE (or a chosen room gone from the hotel): reload every free room. Taken
   * ones leave the selection; the others keep their guests. Returns the taken room numbers, or null if
   * the check failed.
   */
  async function recheck(): Promise<string[] | null> {
    if (!query) return [];
    try {
      const rooms = await allFreeRooms(hotel.id, query.dates);
      const ids = new Set(rooms.map((room) => room.id));
      setResult({ key: keyOf(query), rooms });
      setChosen((list) => list.filter((c) => ids.has(c.roomId)));
      return selection.filter((s) => !ids.has(s.room.id)).map((s) => s.room.roomNumber);
    } catch {
      return null;
    }
  }

  const view: RoomsView = !query
    ? { kind: "noDates" }
    : current?.rooms
      ? { kind: "ready", rooms: current.rooms }
      : current?.failed
        ? { kind: "error" }
        : { kind: "loading", slow: slowKey === key };

  return {
    guests,
    changeGuests,
    placedGuests: guestCount(selection),
    draft,
    dateErrors,
    committed,
    nights: committed ? nightsBetween(committed) : 0,
    view,
    retry,
    changeDates,
    selection,
    unresolvedCount,
    setGroupCount,
    updateGuests,
    edits,
    notice,
    roomErrors,
    setRoomErrors,
    checkAges,
    setCheckAges,
    recheck,
    href,
    totalMinor: selection.reduce((sum, s) => sum + s.room.totalMinor, 0),
    currency: selection[0]?.room.currency,
  };
}

export type Stay = ReturnType<typeof useStay>;

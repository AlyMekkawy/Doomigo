import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import {
  dateErrorsFrom,
  isStayRange,
  MAX_PAGE_LIMIT,
  MAX_ROOMS,
  nightsBetween,
  PAGE_SIZE,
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
  | { kind: "ready"; rooms: Page<Room> };

type Query = { dates: Dates; page: number; reload: number };
type Result = { key: string; rooms?: Page<Room>; failed?: boolean };

const keyOf = (q: Query) => `${q.dates.start}|${q.dates.end}|${q.page}|${q.reload}`;

const toPick = (s: Selected): Pick => ({ roomId: s.room.id, adults: s.adults, childAges: s.childAges });

/** A room from the URL, its counts trimmed to what the room holds now. */
function fromPick(room: Room, pick: Pick): Selected {
  const adults = Math.min(Math.max(1, pick.adults), room.maxOccupancy);
  return { room, adults, childAges: pick.childAges.slice(0, room.maxOccupancy - adults), edited: true };
}

/** The search's guests over the rooms the user hasn't adjusted, after the guests in the ones they have. */
function respread(list: Selected[], guests: number): Selected[] {
  const placed = list.filter((s) => s.edited).reduce((n, s) => n + s.adults + s.childAges.length, 0);
  const counts = spreadAdults(Math.max(0, guests - placed), list.filter((s) => !s.edited).map((s) => s.room.maxOccupancy));
  let next = 0;
  return list.map((s) => (s.edited ? s : { ...s, adults: counts[next++], childAges: [] }));
}

function without(errors: Record<string, string>, roomId: string) {
  const next = { ...errors };
  delete next[roomId];
  return next;
}

const roomsPath = (hotelId: string) => `/hotels/${hotelId}/rooms/available`;

/**
 * C-05 · The stay on this page: dates, the free rooms page by page, the chosen rooms and their guests.
 * The URL follows every change through history.replaceState (Next keeps its router in step, with no
 * server round trip), so a reload, a shared link or the sign-in return shows the same stay.
 */
export function useStay(hotel: Hotel, initial: StayQuery, initialDateErrors: DateErrors) {
  const router = useRouter();
  const guests = searchGuests(initial.guests);
  const firstRooms = hotel.availableRooms;
  const firstDates = { start: initial.checkInDate ?? "", end: initial.checkOutDate ?? "" };
  const firstQuery: Query | null = firstRooms ? { dates: firstDates, page: 1, reload: 0 } : null;

  const [draft, setDraft] = useState<Dates>(firstDates);
  const [dateErrors, setDateErrors] = useState<DateErrors>(initialDateErrors);
  const [query, setQuery] = useState<Query | null>(firstQuery);
  const [result, setResult] = useState<Result | null>(firstQuery && firstRooms ? { key: keyOf(firstQuery), rooms: firstRooms } : null);
  const [slowKey, setSlowKey] = useState<string | null>(null);
  // Rooms from the URL that are on the first page are chosen at once; the others are looked up below.
  const [selection, setSelection] = useState<Selected[]>(() =>
    initial.picks.flatMap((pick) => {
      const room = firstRooms?.items.find((r) => r.id === pick.roomId);
      return room ? [fromPick(room, pick)] : [];
    }),
  );
  const [unresolved, setUnresolved] = useState<Pick[]>(() => (firstRooms ? initial.picks.filter((p) => !firstRooms.items.some((r) => r.id === p.roomId)) : []));
  const [notice, setNotice] = useState<string | null>(null);
  /** Per room: the API's message for it (400 `rooms.N`). */
  const [roomErrors, setRoomErrors] = useState<Record<string, string>>({});
  /** After a Reserve with a child's age missing: show "Choose this child's age" on each empty one. */
  const [checkAges, setCheckAges] = useState(false);

  const committed = query?.dates ?? null;
  const key = query ? keyOf(query) : null;
  const needsFetch = key !== null && result?.key !== key;

  // ---------- Free rooms for the stay, one page at a time ----------
  useEffect(() => {
    if (!query || !key || !needsFetch) return;
    let live = true;
    const slow = setTimeout(() => live && setSlowKey(key), 300); // 07-motion: nothing under 300ms
    api<Page<Room>>(roomsPath(hotel.id), { query: { checkInDate: query.dates.start, checkOutDate: query.dates.end, page: query.page } })
      .then((rooms) => {
        if (!live) return;
        const last = Math.max(1, Math.ceil(rooms.total / PAGE_SIZE));
        // Rooms were taken since this page was chosen: show the last page there is.
        if (rooms.items.length === 0 && query.page > last) return setQuery({ ...query, page: last });
        setResult({ key, rooms });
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

  // ---------- Rooms from the URL that weren't on the first page ----------
  const committedStart = committed?.start;
  const committedEnd = committed?.end;
  useEffect(() => {
    if (!unresolved.length || !committedStart || !committedEnd) return;
    let live = true;
    api<Page<Room>>(roomsPath(hotel.id), { query: { checkInDate: committedStart, checkOutDate: committedEnd, limit: MAX_PAGE_LIMIT } })
      .then((all) => {
        if (!live) return;
        const found = unresolved.flatMap((pick) => {
          const room = all.items.find((r) => r.id === pick.roomId);
          return room ? [fromPick(room, pick)] : [];
        });
        const gone = unresolved.length - found.length;
        setSelection((list) => [...list, ...found].slice(0, MAX_ROOMS));
        setUnresolved([]);
        if (gone) setNotice(gone === 1 ? "1 room you chose is no longer free for these dates." : `${gone} rooms you chose are no longer free for these dates.`);
      })
      .catch(() => {
        if (!live) return;
        setUnresolved([]);
        setNotice("We couldn't check some of the rooms you chose. Choose them again below.");
      });
    return () => {
      live = false;
    };
  }, [unresolved, committedStart, committedEnd, hotel.id]);

  // ---------- The URL ----------
  const href = stayHref(hotel.id, { dates: committed, guests: initial.guests, rooms: initial.rooms, picks: [...selection.map(toPick), ...unresolved] });
  useEffect(() => {
    if (window.location.pathname + window.location.search !== href) window.history.replaceState(null, "", href + window.location.hash);
  }, [href]);

  // ---------- Changes ----------
  function clearSelection(message: string | null) {
    setSelection([]);
    setUnresolved([]);
    setRoomErrors({});
    setCheckAges(false);
    setNotice(message);
  }

  /** New dates fetch page 1 once they make a stay; the chosen rooms belong to the old dates. */
  function changeDates(next: Dates) {
    setDraft(next);
    const errors: DateErrors = {};
    if (/^\d{4}-\d{2}-\d{2}$/.test(next.start) && next.start < today()) errors.start = "Choose today or a later date";
    if (next.start && next.end && next.end <= next.start) errors.end = "Choose a check-out date after check-in";
    setDateErrors(errors);
    const hadRooms = selection.length + unresolved.length > 0;
    if (!next.start && !next.end) {
      setQuery(null);
      return clearSelection(null);
    }
    if (!isStayRange(next) || (committed && next.start === committed.start && next.end === committed.end)) return;
    setQuery({ dates: next, page: 1, reload: 0 });
    clearSelection(hadRooms ? "The dates changed, so choose your rooms again." : null);
  }

  const setPage = (page: number) => setQuery((q) => (q ? { ...q, page } : q));
  const retry = () => setQuery((q) => (q ? { ...q, reload: q.reload + 1 } : q));

  function toggle(room: Room) {
    setNotice(null);
    if (selection.some((s) => s.room.id === room.id)) {
      setSelection((list) => respread(list.filter((s) => s.room.id !== room.id), guests));
      setRoomErrors((errors) => without(errors, room.id));
      return;
    }
    if (selection.length + unresolved.length >= MAX_ROOMS) return setNotice(`You can reserve up to ${MAX_ROOMS} rooms at once.`);
    setSelection((list) => respread([...list, { room, adults: 1, childAges: [], edited: false }], guests));
  }

  function updateGuests(roomId: string, adults: number, childAges: (number | null)[]) {
    setSelection((list) => list.map((s) => (s.room.id === roomId ? { ...s, adults, childAges, edited: true } : s)));
    setRoomErrors((errors) => without(errors, roomId));
  }

  /**
   * After 409 ROOMS_UNAVAILABLE: which chosen rooms are still free (one read of up to 100). Taken ones
   * leave the selection; the page shown reloads. Returns the taken room numbers, or null if the check failed.
   */
  async function recheck(): Promise<string[] | null> {
    if (!committed) return [];
    retry();
    try {
      const all = await api<Page<Room>>(roomsPath(hotel.id), { query: { checkInDate: committed.start, checkOutDate: committed.end, limit: MAX_PAGE_LIMIT } });
      const free = new Map(all.items.map((room) => [room.id, room]));
      const taken = selection.filter((s) => !free.has(s.room.id)).map((s) => s.room.roomNumber);
      setSelection((list) => respread(list.filter((s) => free.has(s.room.id)).map((s) => ({ ...s, room: free.get(s.room.id) ?? s.room })), guests));
      return taken;
    } catch {
      return null;
    }
  }

  const current = result && result.key === key ? result : null;
  const view: RoomsView = !query
    ? { kind: "noDates" }
    : current?.rooms
      ? { kind: "ready", rooms: current.rooms }
      : current?.failed
        ? { kind: "error" }
        : { kind: "loading", slow: slowKey === key };

  return {
    guests,
    draft,
    dateErrors,
    committed,
    nights: committed ? nightsBetween(committed) : 0,
    view,
    page: query?.page ?? 1,
    setPage,
    retry,
    changeDates,
    selection,
    unresolvedCount: unresolved.length,
    toggle,
    updateGuests,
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

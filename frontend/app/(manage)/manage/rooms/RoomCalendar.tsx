"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useRef, useState, useTransition, type CSSProperties, type KeyboardEvent } from "react";
import { EmptyState } from "@/src/components/brand";
import { DataTable, DataTableLayout, LoadingState, NoAccess, PageHeader, Pagination, type Column } from "@/src/components/layouts";
import { Alert, Button, ButtonLink, Dialog, IconButton, Spinner, TextArea, useToast } from "@/src/components/ui";
import { ApiError, api } from "@/src/lib/api";
import { cx } from "@/src/lib/cx";
import { formatDate } from "@/src/lib/format";
import { isCalendarDate, plural } from "../reservations/reservations-query";
import {
  MAX_SPAN_NIGHTS,
  PAGE_SIZE,
  SPAN_NIGHTS,
  addDays,
  availabilityRequest,
  calendarTabStop,
  cellLabel,
  cellsFor,
  countNights,
  datesIn,
  extendSelection,
  isWeekend,
  nextSelection,
  nightsBetween,
  nightsText,
  rangeOf,
  roomsHref,
  runAround,
  type AvailabilityView,
  type Cell,
  type RoomRow,
  type RoomsQuery,
  type Selection,
} from "./room-calendar";
import styles from "./RoomCalendar.module.css";

/** What one fetch returned; `view` is the request it answers. */
type Result = { view: string } & ({ data: AvailabilityView; error?: never } | { error: ApiError; data?: never });
/** The nights a dialog acts on, copied when it opens so a refresh can't change or empty it. */
type Pending = { kind: "block" | "open" | "inspect-block" | "inspect-booking"; room: RoomRow; start: string; end: string; reason?: string | null; reference?: string | null };
type Row = { room: RoomRow; cells: Cell[] };

const MAX_REASON = 500; // backend MAX_BLOCKED_REASON_LENGTH
const SELECTION_HELP = "Selection unchanged. Choose nights within the same stretch, or Clear to start again.";
const asApiError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again."));

/** Copy for a refused change, saying what to do next. */
function changeFailure(err: ApiError): string {
  if (err.code === "ROOM_HAS_FUTURE_BOOKINGS") return "A guest has just booked, or started paying for, some of these nights, so they can't be changed. The calendar is up to date again; choose other nights.";
  if (err.code === "AVAILABILITY_OVERLAP") return "Some of these nights were opened in the meantime. The calendar is up to date again; choose other nights.";
  if (err.status === 400) return "These nights changed since the calendar loaded, or have already passed at your hotel. The calendar is up to date again; choose other nights.";
  return err.message;
}

const LEGEND = [
  { swatch: styles.swatchOpen, label: "Open for booking" },
  { swatch: styles.swatchBooked, label: "Booked · with reference" },
  { swatch: styles.swatchHeld, label: "Held · payment pending" },
  { swatch: styles.swatchBlocked, label: "Blocked" },
  { swatch: styles.swatchNone, label: "Not bookable" },
];

/**
 * M-15 · The moderator's rooms × nights (HTL-08), where nights are blocked, unblocked (HTL-06) and
 * opened for booking (HTL-04). Range, type, view and page live in the URL; `today` is the hotel's.
 */
export function RoomCalendar({ hotelId, query, today }: { hotelId: string; query: RoomsQuery; today: string }) {
  const router = useRouter();
  const { toast, dismiss } = useToast();
  const [shown, setShown] = useOptimistic(query);
  const [navigating, startTransition] = useTransition();
  const range = rangeOf(query, today);
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, setAttempt] = useState(0);
  const request = availabilityRequest(hotelId, query, today, attempt);
  const [roomTypes, setRoomTypes] = useState<string[]>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const changing = useRef(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  /** The grid's one Tab stop (roving tabindex); arrows move it. */
  const [active, setActive] = useState<string | null>(null);
  const focusCell = useRef<string | null>(null);
  /** The last change's Undo toast; starting a new selection closes it so it can't cover the action bar. */
  const undoToast = useRef<number | null>(null);

  useEffect(() => {
    let live = true; // a newer request or a retry makes this answer stale
    const { start, end } = rangeOf(query, today);
    api<AvailabilityView>(`/hotels/${hotelId}/availability`, { query: { startDate: start, endDate: end, roomType: query.type, page: query.page, limit: PAGE_SIZE } })
      .then((data) => {
        if (!live) return;
        const last = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
        if (query.page > last) {
          // A page past the end (an old link, or rooms removed): show the last one instead.
          router.replace(roomsHref({ ...query, page: last }), { scroll: false });
          return;
        }
        setRoomTypes(data.roomTypes);
        setResult({ view: request, data });
      })
      .catch((err: unknown) => {
        if (!live) return;
        const error = asApiError(err);
        if (error.code === "SESSION_EXPIRED") return; // api() already sends it to sign in
        if (error.status === 401) {
          router.replace(`/sign-in?next=${encodeURIComponent(roomsHref(query))}`);
          return;
        }
        setResult({ view: request, error });
      });
    return () => {
      live = false;
    };
  }, [hotelId, query, today, request, attempt, router]);

  // After a change, focus goes back to the first night acted on, once the grid has it again.
  useEffect(() => {
    if (!focusCell.current || !result?.data || result.view !== request || navigating) return;
    const key = calendarTabStop(result.data.items, datesIn(range.start, range.end), focusCell.current);
    if (key) document.querySelector<HTMLElement>(`[data-cell="${key}"]`)?.focus();
    focusCell.current = null;
  }, [result, request, navigating, range.start, range.end]);

  const goTo = (next: RoomsQuery) => {
    setSelection(null);
    setSelectionNotice(null);
    startTransition(() => {
      setShown(next);
      router.push(roomsHref(next), { scroll: false });
    });
  };
  const refresh = () => {
    setSelection(null);
    setSelectionNotice(null);
    setAttempt((n) => n + 1);
  };

  const loading = navigating || result?.view !== request;
  const error = loading ? undefined : result?.error;
  const data = loading ? undefined : result?.data;
  const dates = datesIn(range.start, range.end);
  const rows: Row[] = (data?.items ?? []).map((room) => ({ room, cells: cellsFor(room, dates) }));
  const selectedRoom = selection ? data?.items.find((room) => room.roomId === selection.roomId) : undefined;
  const activeRoom = rows.find((row) => row.cells.some((cell) => `${row.room.roomId}:${cell.date}` === active));
  const activeBooking = activeRoom?.cells.find((cell) => `${activeRoom.room.roomId}:${cell.date}` === active && cell.kind === "booked");

  if (error?.status === 403) {
    return <NoAccess description="Only the moderator of this hotel can manage its rooms." homeHref="/manage" />;
  }

  const availabilityPath = (roomId: string) => `/hotels/${hotelId}/rooms/${roomId}/availability`;
  const patch = (roomId: string, body: Record<string, unknown>) => api(availabilityPath(roomId), { method: "PATCH", body });

  function closeDialog() {
    setPending(null);
    setReason("");
    setDialogError(null);
  }

  /**
   * Runs one change, then refreshes. Success clears the selection and toasts with Undo; a refusal
   * stays in the open dialog (or toasts, for the dialog-less unblock).
   */
  async function change(room: RoomRow, start: string, run: () => Promise<unknown>, done: { title: string; description: string; undo: () => Promise<unknown> }) {
    if (changing.current || !data) return;
    changing.current = true;
    setBusy(true);
    if (undoToast.current !== null) {
      dismiss(undoToast.current);
      undoToast.current = null;
    }
    try {
      await run();
      focusCell.current = `${room.roomId}:${start}`;
      setActive(focusCell.current);
      closeDialog();
      setSelection(null);
      undoToast.current = toast({
        tone: "success",
        title: done.title,
        description: done.description,
        action: {
          label: "Undo",
          onAction: () => {
            if (changing.current) return;
            changing.current = true;
            setBusy(true);
            done
              .undo()
              .then(() => toast({ tone: "success", title: "Change undone", description: `Room ${room.roomNumber} is back as it was.` }))
              .catch((err: unknown) => toast({ tone: "danger", title: "The change couldn't be undone", description: changeFailure(asApiError(err)) }))
              .finally(() => {
                changing.current = false;
                setBusy(false);
                refresh();
              });
          },
        },
      });
    } catch (err) {
      const message = changeFailure(asApiError(err));
      if (pending) setDialogError(message);
      else toast({ tone: "danger", title: "The nights couldn't be changed", description: message });
      setSelection(null);
    } finally {
      changing.current = false;
      setBusy(false);
      refresh();
    }
  }

  function confirmPending() {
    if (!pending) return;
    const { kind, room, start, end } = pending;
    if (kind === "inspect-booking") return;
    if (kind === "inspect-block") {
      if (end < today) return;
      return change(room, start, () => patch(room.roomId, { startDate: start, endDate: end, status: "AVAILABLE" }), {
        title: `Room ${room.roomNumber}: ${plural(nightsBetween(start, end), "night", "nights")} unblocked`,
        description: `${nightsText(start, end)}. Guests can book them again.`,
        undo: () => patch(room.roomId, { startDate: start, endDate: end, status: "BLOCKED", ...(pending.reason ? { blockedReason: pending.reason } : {}) }),
      });
    }
    const nights = nightsText(start, end);
    if (kind === "block") {
      const text = reason.trim();
      return change(room, start, () => patch(room.roomId, { startDate: start, endDate: end, status: "BLOCKED", ...(text ? { blockedReason: text } : {}) }), {
        title: `Room ${room.roomNumber}: ${plural(nightsBetween(start, end), "night", "nights")} blocked`,
        description: `${nights}. Guests can't book them until you unblock them.`,
        undo: () => patch(room.roomId, { startDate: start, endDate: end, status: "AVAILABLE" }),
      });
    }
    return change(room, start, () => api(availabilityPath(room.roomId), { body: { startDate: start, endDate: end } }), {
      title: `Room ${room.roomNumber}: ${plural(nightsBetween(start, end), "night", "nights")} opened`,
      description: `${nights}. Guests can book them now, at the room's current price.`,
      undo: () => patch(room.roomId, { startDate: start, endDate: end, remove: true }),
    });
  }

  /** Inspect occupied nights without changing inventory; select open or not bookable nights. */
  function act(row: Row, index: number) {
    if (busy || loading) return;
    const cell = row.cells[index];
    if (cell.kind === "booked" || cell.kind === "blocked") {
      const run = runAround(row.cells, index);
      setPending({ kind: cell.kind === "booked" ? "inspect-booking" : "inspect-block", room: row.room, start: cell.kind === "blocked" && run.start < today && run.end >= today ? today : run.start, end: run.end, reason: cell.reason, reference: cell.reference });
      return;
    }
    if (cell.date < today || cell.kind === "held") return;
    if (undoToast.current !== null) {
      dismiss(undoToast.current);
      undoToast.current = null;
    }
    const next = nextSelection(selection, row.room.roomId, row.cells, cell.date);
    setSelectionNotice(next === selection && selection ? SELECTION_HELP : null);
    setSelection(next);
  }

  /** Grid keys: arrows move (Shift+←/→ extends a selection), Home/End go to the row's ends, Enter/Space act. */
  function onGridKey(event: KeyboardEvent<HTMLTableElement>) {
    const from = (event.target as HTMLElement).closest<HTMLElement>("[data-cell]");
    if (!from || loading) return;
    const r = Number(from.dataset.row);
    const c = Number(from.dataset.col);
    let [nr, nc] = [r, c];
    if (event.key === "ArrowRight") nc += 1;
    else if (event.key === "ArrowLeft") nc -= 1;
    else if (event.key === "ArrowDown") nr += 1;
    else if (event.key === "ArrowUp") nr -= 1;
    else if (event.key === "Home") {
      nc = 0;
      if (event.ctrlKey) nr = 0;
    } else if (event.key === "End") {
      nc = dates.length;
      if (event.ctrlKey) nr = rows.length - 1;
    }
    else if ((event.key === "Enter" || event.key === " ") && c > 0) {
      event.preventDefault();
      act(rows[r], c - 1);
      return;
    } else return;
    event.preventDefault();
    nr = Math.max(0, Math.min(rows.length - 1, nr));
    nc = Math.max(0, Math.min(dates.length, nc));
    const row = rows[nr];
    if (!busy && event.shiftKey && nr === r && c > 0 && nc > 0) {
      const next = extendSelection(selection, row.room.roomId, row.cells, dates[c - 1], dates[nc - 1]);
      const target = dates[nc - 1];
      setSelectionNotice(next === selection && selection && (target < selection.start || target > selection.end) ? SELECTION_HELP : null);
      setSelection(next);
    }
    const key = nc === 0 ? `${row.room.roomId}:room` : `${row.room.roomId}:${dates[nc - 1]}`;
    setActive(key);
    document.querySelector<HTMLElement>(`[data-cell="${key}"]`)?.focus();
  }

  const inGrid = calendarTabStop(data?.items ?? [], dates, active);
  const tabStop = (key: string) => (key === inGrid ? 0 : -1);

  const meta = loading ? (
    <span className={styles.metaRow} role="status">
      <span>Loading rooms…</span>
      <Spinner size={16} label="" />
    </span>
  ) : (
    <span role="status">
      {data ? `${plural(data.total, query.type ? `${query.type} room` : "active room", query.type ? `${query.type} rooms` : "active rooms")} · ` : ""}
      nights from {formatDate(range.start)} to {formatDate(range.end)}
    </span>
  );

  const typeOptions = [...new Set([...roomTypes, ...(shown.type ? [shown.type] : [])])];
  const viewBar = (
    <div className={styles.viewBar}>
      <nav aria-label="View" className={styles.views}>
        <Link href={roomsHref({ ...shown, view: "calendar" })} aria-current={shown.view === "calendar" ? "page" : undefined} className={styles.view} scroll={false} onClick={() => { setSelection(null); setSelectionNotice(null); }}>
          Calendar
        </Link>
        <Link href={roomsHref({ ...shown, view: "list" })} aria-current={shown.view === "list" ? "page" : undefined} className={styles.view} scroll={false} onClick={() => { setSelection(null); setSelectionNotice(null); }}>
          Room list
        </Link>
      </nav>
      <div className={styles.controls}>
        <div className={styles.rangeGroup} role="group" aria-label="Nights shown">
          <IconButton icon="chevronLeft" label="Previous two weeks" size="sm" onClick={() => goTo({ ...shown, from: addDays(range.start, -SPAN_NIGHTS), to: addDays(range.end, -SPAN_NIGHTS), page: 1 })} />
          <RangeControl start={range.start} end={range.end} onApply={(start, end) => goTo({ ...shown, from: start, to: end, page: 1 })} />
          <IconButton icon="chevronRight" label="Next two weeks" size="sm" onClick={() => goTo({ ...shown, from: addDays(range.start, SPAN_NIGHTS), to: addDays(range.end, SPAN_NIGHTS), page: 1 })} />
        </div>
        <label className={styles.inline}>
          <span>Type</span>
          <select className={styles.compact} value={shown.type ?? ""} onChange={(e) => goTo({ ...shown, type: e.target.value || undefined, page: 1 })}>
            <option value="">All types</option>
            {typeOptions.map((type) => (
              <option key={type} value={type}>{type}</option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );

  let content;
  if (loading) {
    content = <LoadingState label="Loading rooms" />;
  } else if (error?.status === 404) {
    content = <EmptyState compact icon="hotel" title="Your hotel isn't active" description="An admin has deactivated your hotel, so its rooms can't be shown. Contact an admin if you think this is a mistake." />;
  } else if (error) {
    content = (
      <Alert tone="danger" title="We couldn't load your rooms" action={<Button size="sm" onClick={refresh}>Try again</Button>}>
        {error.message}
      </Alert>
    );
  } else if (data && data.total === 0 && !loading) {
    content = query.type ? (
      <EmptyState compact icon="search" title={`No ${query.type} rooms`} description="None of your active rooms has this type." actions={<Button onClick={() => goTo({ ...shown, type: undefined, page: 1 })}>Show all types</Button>} />
    ) : (
      <EmptyState title="No rooms yet" description="Add your first room, then open its nights for booking." actions={<ButtonLink href="/manage/rooms/new" variant="primary" iconStart="plus">Add room</ButtonLink>} />
    );
  } else if (shown.view === "list") {
    content = (
      <div className={styles.list}>
        <DataTable caption={`Rooms, with their nights from ${formatDate(range.start)} to ${formatDate(range.end)}`} columns={listColumns} rows={rows} getRowId={(row) => row.room.roomId} loading={loading} empty={null} />
      </div>
    );
  } else {
    content = (
      <div className={styles.calendar}>
        <ul aria-label="Legend" className={styles.legend}>
          {LEGEND.map((item) => (
            <li key={item.label}>
              <span aria-hidden="true" className={cx(styles.swatch, item.swatch)} />
              {item.label}
            </li>
          ))}
        </ul>
        <div className={styles.scroller}>
          <table className={styles.grid} role="grid" aria-multiselectable="true" style={{ "--nights": dates.length } as CSSProperties} onKeyDown={onGridKey}>
            <caption className="dg-sr-only">
              {/* formatDate, not formatDateRange: Intl range spacing differs between Node and browsers, which broke hydration. */}
              Room status per night, {formatDate(range.start)} to {formatDate(range.end)}. Arrow keys move between nights; Enter selects or shows details; Shift with left or right arrow extends a selection.
            </caption>
            <colgroup>
              <col className={styles.roomCol} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className={cx(styles.roomHead, "dg-overline")}>Room</th>
                {dates.map((date) => {
                  const [weekday, day] = formatDate(date).split(" ");
                  return (
                    <th key={date} scope="col" className={cx(styles.nightHead, isWeekend(date) && styles.weekend, date === today && styles.today)} aria-label={date === today ? `${weekday} ${day}, today` : undefined}>
                      <span className={styles.weekday}>{date === today ? "Today" : weekday}</span>
                      <span className={cx(styles.day, "dg-tnum")}>{day}</span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => {
                const { room, cells } = row;
                const roomKey = `${room.roomId}:room`;
                return (
                  <tr key={room.roomId}>
                    <th scope="row" className={styles.roomCell}>
                      <Link href={`/manage/rooms/${room.roomId}`} className={styles.roomLink} data-cell={roomKey} data-row={r} data-col={0} tabIndex={tabStop(roomKey)} onFocus={() => setActive(roomKey)}>
                        <span className="dg-mono" translate="no">{room.roomNumber}</span>
                        <span className={styles.roomType}>{room.roomType}</span>
                      </Link>
                    </th>
                    {cells.map((cell, index) => {
                      const past = cell.date < today;
                      const selectable = !past && (cell.kind === "open" || cell.kind === "none");
                      const selected = selection?.roomId === room.roomId && cell.date >= selection.start && cell.date <= selection.end;
                      const key = `${room.roomId}:${cell.date}`;
                      const label = cellLabel(room.roomNumber, cell, past, selected) + (cell.kind === "blocked" ? ". Press Enter to view block details" : "");
                      // A blocked run that began in the past shows its label again on today's night.
                      const labelled = cell.runStart || (cell.kind === "blocked" && index > 0 && cells[index - 1].date < today && !past);
                      // The label may spill over the rest of its run, never past it.
                      const runNights = labelled ? nightsBetween(cell.date, runAround(cells, index).end) : 0;
                      const run = cx(styles.run, cell.runStart && styles.runStart, cell.runEnd && styles.runEnd);
                      const text = cell.kind === "booked" ? cell.reference : cell.kind === "held" ? "Held" : cell.kind === "blocked" ? (cell.reason ?? "Blocked") : null;
                      const runLabel = labelled && text ? (
                        <span className={styles.runLabel} style={{ "--run": runNights } as CSSProperties} title={text}>
                          {cell.kind === "booked" ? <span className="dg-mono" translate="no">{text}</span> : text}
                        </span>
                      ) : null;
                      let body;
                      if (cell.kind === "booked") {
                        body = (
                          <span aria-hidden="true" className={cx(run, styles.booked, styles.actionable)}>
                            {runLabel}
                          </span>
                        );
                      } else if (cell.kind === "held") body = <span aria-hidden="true" className={cx(run, styles.held)}>{runLabel}</span>;
                      else if (cell.kind === "blocked") body = <span aria-hidden="true" className={cx(run, styles.blocked, !past && styles.actionable)}>{runLabel}</span>;
                      else body = <span aria-hidden="true" className={cx(cell.kind === "open" ? styles.open : styles.none, selectable && styles.actionable)} />;
                      return (
                        <td
                          key={cell.date}
                          role="gridcell"
                          aria-label={label}
                          aria-selected={selectable ? selected : undefined}
                          data-cell={key}
                          data-row={r}
                          data-col={index + 1}
                          tabIndex={tabStop(key)}
                          onFocus={() => setActive(key)}
                          onClick={() => act(row, index)}
                          className={cx(styles.night, past && styles.past, isWeekend(cell.date) && styles.weekendCol, cell.date === today && styles.todayCol, selected && styles.selected)}
                        >
                          {body}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  const nightsSelected = selection ? nightsBetween(selection.start, selection.end) : 0;
  // Always on screen (sticky) and always there (no layout shift): the how-to, or the selection and its action.
  const actionBar =
    shown.view === "calendar" && rows.length > 0 && !error ? (
      <div className={cx(styles.actionBar, selection && styles.actionBarActive)} role="region" aria-label="Selected nights">
        <p className={styles.actionText} role="status">
          {selection && selectedRoom ? (
            <>
              <strong>Room {selectedRoom.roomNumber}</strong> · {nightsText(selection.start, selection.end)}
              {selectionNotice ? <span className={styles.selectionNotice}>{selectionNotice}</span> : null}
            </>
          ) : activeBooking ? null : (
            "Select nights within one open or not bookable stretch. Select a block or booking for details."
          )}
          {activeBooking && activeRoom ? <span className={styles.selectionNotice}>Room {activeRoom.room.roomNumber} · Booking <span className="dg-mono" translate="no">{activeBooking.reference}</span>. Press Enter or tap the night for details.</span> : null}
        </p>
        {selection && selectedRoom ? (
          <div className={styles.actionButtons}>
            <Button size="sm" variant="ghost" onClick={() => { setSelection(null); setSelectionNotice(null); }}>Clear</Button>
            <Button
              size="sm"
              variant="strong"
              iconStart={selection.kind === "open" ? "ban" : "plus"}
              aria-haspopup="dialog"
              disabled={busy || loading}
              onClick={() => setPending({ kind: selection.kind === "open" ? "block" : "open", room: selectedRoom, start: selection.start, end: selection.end })}
            >
              {selection.kind === "open" ? `Block ${plural(nightsSelected, "night", "nights")}` : `Open ${plural(nightsSelected, "night", "nights")}`}
            </Button>
          </div>
        ) : null}
      </div>
    ) : null;

  const isBlock = pending?.kind === "block";
  const isUnblock = pending?.kind === "inspect-block";
  const isBooking = pending?.kind === "inspect-booking";
  const inspecting = isUnblock || isBooking;
  const pendingAction = isUnblock ? "Unblock" : isBlock ? "Block" : "Open";
  const pendingNights = pending ? nightsBetween(pending.start, pending.end) : 0;
  let pendingHint = "Guests can book them at the room's current price. Change single nights' prices on the room's page.";
  if (isBlock) pendingHint = "Guests can't book blocked nights. You can unblock them at any time.";
  else if (isBooking) pendingHint = "Open the reservation to view its details.";
  else if (isUnblock) pendingHint = pending && pending.end < today
    ? "These nights are in the past and can't be changed."
    : "Unblock only these shown nights to let guests book them again.";
  return (
    <DataTableLayout
      header={<PageHeader density="compact" title="Rooms & availability" meta={meta} actions={<ButtonLink href="/manage/rooms/new" variant="primary" iconStart="plus" size="sm">Add room</ButtonLink>} />}
      views={viewBar}
      pagination={
        data && data.total > 0 && !error ? (
          <>
            {actionBar}
            <Pagination page={shown.page} pageSize={PAGE_SIZE} total={data.total} onPageChange={(page) => goTo({ ...shown, page })} />
          </>
        ) : null
      }
    >
      {content}

      <Dialog
        open={pending !== null}
        onClose={() => {
          if (!busy) closeDialog();
        }}
        dismissible={!busy}
        size="sm"
        title={pending ? inspecting ? `Room ${pending.room.roomNumber}: ${isBooking ? "booking" : "blocked nights"}` : `${pendingAction} ${plural(pendingNights, "night", "nights")} in room ${pending.room.roomNumber}?` : ""}
        description={pending ? `${nightsText(pending.start, pending.end)}. ${pendingHint}` : undefined}
        footer={
          dialogError ? (
            <Button variant="strong" onClick={closeDialog}>Choose other nights</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={closeDialog} disabled={busy}>{inspecting ? "Close" : "Cancel"}</Button>
              {isBooking ? (
                <ButtonLink variant="strong" href={`/manage/reservations?reference=${encodeURIComponent(pending?.reference ?? "")}`}>View reservation</ButtonLink>
              ) : (
                <Button variant="strong" loading={busy} disabled={loading || (isUnblock && !!pending && pending.end < today)} loadingLabel={isUnblock ? "Unblocking…" : isBlock ? "Blocking…" : "Opening…"} onClick={() => void confirmPending()}>
                  {pendingAction} {plural(pendingNights, "night", "nights")}
                </Button>
              )}
            </>
          )
        }
      >
        {isUnblock && !dialogError ? <p className={styles.detailText}><strong>Reason</strong>{"\n"}{pending?.reason ?? "No reason provided."}</p> : null}
        {isBooking ? <p className={styles.detailText}>Reservation <span className="dg-mono" translate="no">{pending?.reference}</span></p> : null}
        {isBlock && !dialogError ? (
          <TextArea
            id="block-reason"
            label="Reason"
            optional
            rows={3}
            maxLength={MAX_REASON}
            help="Only your hotel's staff see it, for example Renovation."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        ) : null}
        {dialogError ? <p role="alert" className={styles.dialogError}>{dialogError}</p> : null}
      </Dialog>
    </DataTableLayout>
  );
}

const listColumns: Column<Row>[] = [
  {
    id: "room",
    header: "Room",
    primary: true,
    cell: ({ room }) => (
      <Link href={`/manage/rooms/${room.roomId}`} className={styles.roomLink} aria-label={`Room ${room.roomNumber}, edit`}>
        <span className="dg-mono" translate="no">{room.roomNumber}</span>
      </Link>
    ),
  },
  { id: "type", header: "Type", cell: ({ room }) => room.roomType },
  { id: "open", header: "Open nights", align: "end", cell: ({ cells }) => <span className="dg-tnum">{countNights(cells).open}</span> },
  { id: "taken", header: "Booked or held", align: "end", cell: ({ cells }) => <span className="dg-tnum">{countNights(cells).taken}</span> },
  { id: "blocked", header: "Blocked", align: "end", cell: ({ cells }) => <span className="dg-tnum">{countNights(cells).blocked}</span> },
];

/** From and To, compact as in the comp. A complete, valid range applies at once; anything else waits and says why. */
function RangeControl({ start, end, onApply }: { start: string; end: string; onApply: (start: string, end: string) => void }) {
  const [draft, setDraft] = useState({ start, end });
  const [synced, setSynced] = useState({ start, end });
  // The URL moved (the arrows, Back): show its range.
  if (synced.start !== start || synced.end !== end) {
    setSynced({ start, end });
    setDraft({ start, end });
  }
  const complete = isCalendarDate(draft.start) && isCalendarDate(draft.end);
  const problem = !complete
    ? null
    : draft.end < draft.start
      ? "Choose a To date on or after From."
      : nightsBetween(draft.start, draft.end) > MAX_SPAN_NIGHTS
        ? `Show at most ${MAX_SPAN_NIGHTS} nights at a time.`
        : null;
  const edit = (next: { start: string; end: string }) => {
    setDraft(next);
    const ok = isCalendarDate(next.start) && isCalendarDate(next.end) && next.end >= next.start && nightsBetween(next.start, next.end) <= MAX_SPAN_NIGHTS;
    if (ok && (next.start !== start || next.end !== end)) onApply(next.start, next.end);
  };
  return (
    <>
      <label className={styles.inline}>
        <span>From</span>
        <input type="date" className={styles.compact} value={draft.start} onChange={(e) => edit({ ...draft, start: e.target.value })} aria-describedby={problem ? "range-problem" : undefined} />
      </label>
      <label className={styles.inline}>
        <span>To</span>
        <input type="date" className={styles.compact} value={draft.end} aria-invalid={problem ? true : undefined} aria-describedby={problem ? "range-problem" : undefined} onChange={(e) => edit({ ...draft, end: e.target.value })} />
      </label>
      {problem ? (
        <p id="range-problem" role="alert" className={styles.rangeProblem}>
          {problem}
        </p>
      ) : null}
    </>
  );
}

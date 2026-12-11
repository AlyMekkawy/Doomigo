"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type MouseEvent } from "react";
import { EmptyState } from "@/src/components/brand";
import { ErrorState, FormSection, LoadingState, ManagementFormLayout, NoAccess, PageHeader, type FormSectionStatus } from "@/src/components/layouts";
import { Alert, Badge, Button, ButtonLink, ConfirmDialog, DateRangePicker, Dialog, IconButton, NumberStepper, PhotoActions, StatusBadge, TextArea, TextField, openPhotoMenu, useToast } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { focusFirstError } from "@/src/lib/auth";
import { formatDate, formatDateRange, formatMoney } from "@/src/lib/format";
import { moveItem } from "@/src/lib/move";
import type { RoomNightStatus, RoomStatus } from "@/src/lib/status";
import { checkPrice, checkRanges, parsePriceMinor, PRICE_CURRENCY, priceText, rangeNights, splitRange, type DraftRange, type RangeErrors } from "../room-form";
import styles from "../RoomForm.module.css";

/** A run of consecutive nights with one status, both ends included. */
type DateRun = { startDate: string; endDate: string; nightCount: number; status: RoomNightStatus; blockedReason: string | null };

/** GET /api/hotels/:id/rooms/:roomId (the fields this page reads). */
type ManagedRoom = {
  id: string;
  roomNumber: string;
  roomType: string;
  bedCount?: number;
  maxOccupancy: number;
  basePriceMinor: number;
  currency: string;
  images: Array<{ id: string; url: string }>;
  status: RoomStatus;
  /** Today in the hotel's time zone: the first night that can still be changed. */
  today: string;
  dateRanges: DateRun[];
};

/** PATCH /api/hotels/:id/rooms/:roomId response. */
type UpdatedRoom = Pick<ManagedRoom, "bedCount" | "maxOccupancy" | "basePriceMinor" | "status"> & { repricedNights: number };

const MAX_REASON = 500;
const PRICE_ID = "room-price";
const PRICE_LABEL = `Price per night (${PRICE_CURRENCY})`;

const asApiError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again."));
const countNights = (n: number) => `${n} ${n === 1 ? "night" : "nights"}`;
const runKey = (run: DateRun) => `${run.startDate}:${run.status}`;

/** Copy for a failed POST …/availability, saying what to do next. */
function rangeFailure(err: ApiError): RangeErrors {
  if (err.code === "AVAILABILITY_OVERLAP") return { end: "Some of these nights are already set for this room. Choose other dates." };
  const fields = fieldErrors(err);
  // checkRanges already caught the rest, so a refused start is "today" in the hotel's time zone having moved on.
  if (fields.startDate) return { start: "This date has already passed at your hotel. Choose a later first night." };
  if (fields.endDate) return { end: "Choose a last night on or after the first night, within 366 nights." };
  return { end: err.message };
}

/** Copy for a failed remove, block or unblock of dates the room already has. */
function runFailure(err: ApiError): string {
  if (err.code === "ROOM_HAS_FUTURE_BOOKINGS") return "A guest has just booked, or started paying for, some of these nights, so they can't be changed. The dates are up to date again below.";
  if (err.status === 400) return "These dates changed since the page loaded. They're up to date again below. Try again.";
  return err.message;
}

/** M-16 · Loads the room, then shows the edit form, or why it can't. */
export function EditRoom({ hotelId, roomId }: { hotelId: string; roomId: string | null }) {
  const [room, setRoom] = useState<ManagedRoom | null>(null);
  const [error, setError] = useState<ApiError | null>(roomId ? null : new ApiError(404, "NOT_FOUND", "Room not found"));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!roomId) return;
    let live = true;
    api<ManagedRoom>(`/hotels/${hotelId}/rooms/${roomId}`)
      .then((r) => live && setRoom(r))
      .catch((err) => live && setError(asApiError(err)));
    return () => {
      live = false;
    };
  }, [hotelId, roomId, attempt]);

  if (room) return <EditRoomForm hotelId={hotelId} initial={room} />;
  if (error?.status === 403) return <NoAccess description="Only the moderator of this hotel can edit its rooms." homeHref="/manage" />;
  if (error?.status === 404) return <RoomNotFound />;
  if (error) {
    return (
      <ErrorState
        title="We couldn't load this room"
        onRetry={() => {
          setError(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  return <LoadingState label="Loading room" />;
}

function RoomNotFound() {
  return (
    <EmptyState
      compact
      icon="search"
      headingLevel={1}
      title="We can't find that room"
      description="It may have been deleted. Check the link, or find the room in Rooms & availability."
      actions={<ButtonLink href="/manage/rooms" variant="primary">Rooms &amp; availability</ButtonLink>}
    />
  );
}

/** Which dialog is open. Remove and block act on `dialogRun`. */
type Pending = "remove" | "block" | "deactivate" | "delete" | "discard";

/**
 * M-16 · Edit a room's beds, guests and price (HTL-05), open more dates (HTL-04), remove, block or
 * unblock dates it has (HTL-05, HTL-06), and deactivate or delete it (HTL-06). Saving sends the
 * field changes first, then opens each new range in turn; if a range fails, what was saved stays
 * saved and only the remaining ranges are retried. Date actions on existing nights apply at once.
 */
function EditRoomForm({ hotelId, initial }: { hotelId: string; initial: ManagedRoom }) {
  const router = useRouter();
  const { toast } = useToast();
  const path = `/hotels/${hotelId}/rooms/${initial.id}`;
  const summaryRef = useRef<HTMLDivElement>(null);
  const formErrorRef = useRef<HTMLDivElement>(null);
  const nextKey = useRef(1);
  const focusRun = useRef<string | null>(null);
  const leaving = useRef(false);

  const [room, setRoom] = useState(initial);
  const [ordering, setOrdering] = useState(false);

  // HTL-01: the first photo is the room's cover. Photos only come with a new room, so moving one
  // is the only change here, and it saves at once.
  async function movePhoto(from: number, to: number) {
    setOrdering(true);
    try {
      const saved = await api<{ images: ManagedRoom["images"] }>(path, { method: "PATCH", body: { photoOrder: moveItem(room.images, from, to).map((img) => img.id) } });
      setRoom((r) => ({ ...r, images: saved.images }));
      toast({ tone: "success", title: to === 0 ? "Cover photo changed" : "Photo moved" });
    } catch (err) {
      toast({ tone: "danger", title: "The photos weren't reordered", description: err instanceof ApiError ? err.message : "Try again in a moment." });
    } finally {
      setOrdering(false);
    }
  }
  const [beds, setBeds] = useState(initial.bedCount ?? 1);
  const [bedsTouched, setBedsTouched] = useState(false); // a room with no bed count shows 1, which is still a choice to save
  const [guests, setGuests] = useState(initial.maxOccupancy);
  const [price, setPrice] = useState(priceText(initial.basePriceMinor));
  const [ranges, setRanges] = useState<DraftRange[]>([]);

  const [priceError, setPriceError] = useState<string>();
  const [rangeErrors, setRangeErrors] = useState<Record<number, RangeErrors>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [gone, setGone] = useState(false);

  const [pending, setPending] = useState<Pending | null>(null);
  // Not cleared on close, so the dialog keeps its text until it has closed.
  const [dialogRun, setDialogRun] = useState<DateRun | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const [blocking, setBlocking] = useState(false);
  const [unblocking, setUnblocking] = useState<ReadonlySet<string>>(new Set());

  const inactive = room.status === "INACTIVE";
  // Deactivation is refused while stays use the room (HTL-06); runs come in date order, so the last one ends them.
  const lastStay = room.dateRanges.filter((r) => r.status === "BOOKED" || r.status === "HELD").at(-1)?.endDate;
  const savedBeds = room.bedCount ?? 1;
  const priceChanged = parsePriceMinor(price) !== room.basePriceMinor;
  const bedsChanged = room.bedCount === undefined ? bedsTouched : beds !== savedBeds;
  const fieldsChanged = bedsChanged || guests !== room.maxOccupancy || priceChanged;
  const dirty = !inactive && (fieldsChanged || ranges.length > 0);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!leaving.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /**
   * Shows a newer copy of the room. Fields the user hasn't changed follow it (someone else may have
   * edited the room); fields they have changed keep their edit.
   */
  const roomRef = useRef(initial);
  const applyRoom = useCallback((next: ManagedRoom) => {
    const old = roomRef.current;
    roomRef.current = next;
    setRoom(next);
    setBeds((b) => (b === (old.bedCount ?? 1) ? (next.bedCount ?? 1) : b));
    setGuests((g) => (g === old.maxOccupancy ? next.maxOccupancy : g));
    setPrice((p) => (parsePriceMinor(p) === old.basePriceMinor ? priceText(next.basePriceMinor) : p));
  }, []);

  // Runs after Dialog's own effect (children first), so it wins over the dialog restoring focus to a button that's gone.
  useEffect(() => {
    if (pending === "block") return document.getElementById("block-reason")?.focus();
    if (pending || !focusRun.current) return;
    const start = focusRun.current;
    focusRun.current = null;
    (document.querySelector<HTMLElement>(`[data-run="${start}"] button`) ?? document.getElementById("add-date-range"))?.focus();
  }, [pending, room]);

  /** Re-reads the room after a change, here or elsewhere. */
  const refresh = useCallback(async (): Promise<ManagedRoom | null> => {
    try {
      const next = await api<ManagedRoom>(path);
      applyRoom(next);
      return next;
    } catch (err) {
      const e = asApiError(err);
      if (e.status === 404) setGone(true);
      else if (e.status === 403) setForbidden(true);
      // Anything else: keep what's on screen; the next action reports its own failure.
      if (e.status === 404 || e.status === 403) leaving.current = true; // the form is gone, so is its unsaved warning
      return null;
    }
  }, [path, applyRoom]);

  if (forbidden) return <NoAccess description="Only the moderator of this hotel can edit its rooms." homeHref="/manage" />;
  if (gone) return <RoomNotFound />;

  /** 403 replaces the page; so does a 404, unless the room was only deactivated. True when the action should stop. */
  function replacedBy(err: ApiError) {
    if (err.status === 403) {
      setForbidden(true);
      leaving.current = true;
      return true;
    }
    if (err.status !== 404) return false;
    // The change routes only see active rooms, so a 404 can also mean someone deactivated it: the GET tells which.
    void refresh().then((next) => {
      if (!next) return;
      closeDialog();
      toast(next.status === "INACTIVE"
        ? { tone: "warning", title: `Room ${next.roomNumber} was deactivated`, description: "Someone deactivated it while you were editing, so it can't be changed. You can still delete it." }
        : { tone: "danger", title: "That change didn't go through", description: "Please try again." });
    });
    return true;
  }

  function updateRange(key: number, next: { start: string; end: string }) {
    const list = ranges.map((r) => (r.key === key ? { ...r, ...next } : r));
    setRanges(list);
    // Once a range has an error, re-check them all as the dates change (an overlap involves two rows).
    if (Object.keys(rangeErrors).length) setRangeErrors(checkRanges(list, room.today, room.dateRanges));
  }
  function addRange() {
    const key = nextKey.current++;
    setRanges((list) => [...list, { key, start: "", end: "" }]);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`#range-${key} input`)?.focus());
  }
  function removeRange(key: number) {
    const list = ranges.filter((r) => r.key !== key);
    setRanges(list);
    if (Object.keys(rangeErrors).length) setRangeErrors(checkRanges(list, room.today, room.dateRanges));
    // The focused Remove button is about to disappear.
    document.getElementById("add-date-range")?.focus();
  }

  const rangeProblems = ranges.filter((r) => rangeErrors[r.key]);
  const problemCount = (priceError ? 1 : 0) + rangeProblems.length;

  /** Cancel and the breadcrumb are links inside the form: ask before they discard unsaved changes. */
  function guardLinks(event: MouseEvent<HTMLFormElement>) {
    if (!(busy || dirty) || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!(event.target as Element).closest('a[href="/manage/rooms"]')) return;
    event.preventDefault();
    if (!busy) setPending("discard");
  }

  function showSaveError(err: ApiError, form: HTMLFormElement) {
    if (replacedBy(err)) return;
    const fields = fieldErrors(err);
    if (fields.basePriceMinor) {
      setPriceError(checkPrice("0"));
      return focusFirstError(form);
    }
    // Beds and guests come from bounded steppers, so a server error there can only be shown above the form.
    setFormError(fields.bedCount ?? fields.maxOccupancy ?? err.message);
    requestAnimationFrame(() => formErrorRef.current?.focus());
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !dirty) return;
    const form = event.currentTarget;
    setFormError(null);
    setNotice(null);

    const foundPrice = priceChanged ? checkPrice(price) : undefined;
    const foundRanges = checkRanges(ranges, room.today, room.dateRanges);
    setPriceError(foundPrice);
    setRangeErrors(foundRanges);
    const count = (foundPrice ? 1 : 0) + Object.keys(foundRanges).length;
    setShowSummary(count >= 2);
    if (count >= 2) {
      requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }
    if (count === 1) return focusFirstError(form);

    setBusy(true);
    let saved: UpdatedRoom | null = null;
    if (fieldsChanged) {
      const body: Partial<Record<"bedCount" | "maxOccupancy" | "basePriceMinor", number>> = {};
      if (bedsChanged) body.bedCount = beds;
      if (guests !== room.maxOccupancy) body.maxOccupancy = guests;
      if (priceChanged) body.basePriceMinor = parsePriceMinor(price)!;
      try {
        saved = await api<UpdatedRoom>(path, { method: "PATCH", body });
      } catch (err) {
        setBusy(false);
        return showSaveError(asApiError(err), form);
      }
      const { bedCount, maxOccupancy, basePriceMinor } = saved;
      applyRoom({ ...roomRef.current, bedCount, maxOccupancy, basePriceMinor });
      setPrice(priceText(basePriceMinor));
    }

    let left = ranges;
    let opened = 0;
    for (const range of ranges) {
      try {
        await api(`${path}/availability`, { body: { startDate: range.start, endDate: range.end } });
        left = left.filter((r) => r.key !== range.key);
        opened += rangeNights(range.start, range.end);
      } catch (err) {
        const e = asApiError(err);
        setBusy(false);
        if (replacedBy(e)) return;
        setRanges(left);
        setRangeErrors({ [range.key]: rangeFailure(e) });
        if (saved || opened) {
          const done = [saved ? "Your changes to the room" : null, opened ? `${countNights(opened)} of new dates` : null].filter(Boolean).join(" and ");
          setNotice(`${done} were saved. Fix the date range below and save again.`);
        }
        await refresh();
        return focusFirstError(form);
      }
    }

    setBusy(false);
    setRanges([]);
    setRangeErrors({});
    setShowSummary(false);
    const details = [
      saved ? `${formatMoney(saved.basePriceMinor, room.currency)} a night` : null,
      saved?.repricedNights ? `${countNights(saved.repricedNights)} repriced` : null,
      opened ? `${countNights(opened)} opened for booking` : null,
    ].filter(Boolean);
    toast({ tone: "success", title: `Room ${room.roomNumber} saved`, description: details.join(" · ") || undefined });
    await refresh();
  }

  /** Remove, block or unblock a run of existing nights; the API takes at most 366 nights per call. */
  async function changeRun(run: DateRun, change: { remove: true } | { status: "BLOCKED"; blockedReason?: string } | { status: "AVAILABLE" }) {
    try {
      for (const piece of splitRange(run.startDate, run.endDate)) {
        await api(`${path}/availability`, { method: "PATCH", body: { ...piece, ...change } });
      }
      return null;
    } catch (err) {
      const e = asApiError(err);
      return replacedBy(e) ? "" : runFailure(e);
    } finally {
      await refresh();
    }
  }

  /** The acted-on row re-renders with other buttons, so focus goes back to it once any dialog has closed (see the effect below). */
  function refocus(run: DateRun) {
    focusRun.current = run.startDate;
  }

  function openRunDialog(kind: "remove" | "block", run: DateRun) {
    setDialogRun(run);
    setPending(kind);
  }

  function closeDialog() {
    setPending(null);
    setDialogError(null);
    setReason("");
    setReasonError(undefined);
  }

  async function removeRun(run: DateRun) {
    const failure = await changeRun(run, { remove: true });
    if (failure === null) {
      closeDialog();
      refocus(run);
      toast({ tone: "success", title: `${formatDateRange(run.startDate, run.endDate)} removed`, description: "Guests can no longer book these nights." });
    } else setDialogError(failure);
  }

  async function blockRun(run: DateRun) {
    const text = reason.trim();
    if (text.length > MAX_REASON) return setReasonError(`Keep the reason to ${MAX_REASON} characters or fewer.`);
    setBlocking(true);
    const failure = await changeRun(run, { status: "BLOCKED", ...(text ? { blockedReason: text } : {}) });
    setBlocking(false);
    if (failure === null) {
      closeDialog();
      refocus(run);
      toast({ tone: "success", title: `${formatDateRange(run.startDate, run.endDate)} blocked`, description: "Guests can't book these nights until you unblock them." });
    } else setDialogError(failure);
  }

  async function unblockRun(run: DateRun) {
    const key = runKey(run);
    setUnblocking((keys) => new Set(keys).add(key));
    refocus(run); // before the change, so the re-read room it brings moves focus
    const failure = await changeRun(run, { status: "AVAILABLE" });
    setUnblocking((keys) => { const next = new Set(keys); next.delete(key); return next; });
    if (failure === null) {
      toast({
        tone: "success",
        title: `${formatDateRange(run.startDate, run.endDate)} unblocked`,
        description: "Guests can book these nights again.",
        action: {
          label: "Undo",
          onAction: () => {
            void changeRun(run, { status: "BLOCKED", ...(run.blockedReason ? { blockedReason: run.blockedReason } : {}) }).then((undoFailure) => {
              if (undoFailure) toast({ tone: "danger", title: "The dates couldn't be blocked again", description: undoFailure });
            });
          },
        },
      });
    } else if (failure) toast({ tone: "danger", title: "The dates couldn't be unblocked", description: failure });
  }

  async function deactivate() {
    try {
      await api(path, { method: "PATCH", body: { status: "INACTIVE" } });
    } catch (err) {
      const e = asApiError(err);
      if (replacedBy(e)) return;
      return setDialogError(
        e.code === "ROOM_HAS_FUTURE_BOOKINGS"
          ? "This room has upcoming stays, or a guest is paying for one. You can deactivate it once those stays are over."
          : e.message,
      );
    }
    closeDialog();
    applyRoom({ ...roomRef.current, status: "INACTIVE" });
    setRanges([]);
    setRangeErrors({});
    setPriceError(undefined);
    setFormError(null);
    setNotice(null);
    setShowSummary(false);
    await refresh();
    toast({ tone: "success", title: `Room ${room.roomNumber} deactivated`, description: "Guests can no longer find or book it." });
  }

  async function deleteRoom() {
    try {
      await api(path, { method: "DELETE" });
    } catch (err) {
      const e = asApiError(err);
      if (replacedBy(e)) return;
      return setDialogError(
        e.code === "ROOM_HAS_BEEN_RESERVED"
          ? `This room has been booked before, so it can't be deleted.${inactive || lastStay ? "" : " Deactivate it instead."}`
          : e.message,
      );
    }
    leaving.current = true;
    closeDialog();
    toast({ tone: "success", title: `Room ${room.roomNumber} deleted` });
    router.push("/manage/rooms");
  }

  const heading = `Room ${room.roomNumber}`;
  const status = (bad: boolean, done: boolean): FormSectionStatus => (bad ? "error" : done ? "complete" : "pending");
  const sections = [
    { id: "room", label: "Room", status: "complete" as const },
    ...(inactive
      ? []
      : [
          { id: "capacity", label: "Beds and guests", status: "complete" as const },
          { id: "price", label: "Price", status: status(Boolean(priceError), !checkPrice(price)) },
        ]),
    { id: "photos-section", label: "Photos", status: "complete" as const },
    {
      id: "dates",
      label: "Bookable dates",
      status: status(rangeProblems.length > 0, room.dateRanges.length > 0 && ranges.every((r) => r.start && r.end)),
    },
  ];
  const changeable = (run: DateRun) => run.status === "AVAILABLE" || run.status === "BLOCKED";
  const rangesDisabled = busy || inactive;

  return (
    <>
      <ManagementFormLayout
        onSubmit={onSubmit}
        onClickCapture={guardLinks}
        aria-label={`Edit ${heading}`}
        header={
          <PageHeader
            density="compact"
            title={heading}
            breadcrumbs={[{ label: "Rooms & availability", href: "/manage/rooms" }, { label: heading }]}
            meta={
              <span className={styles.meta}>
                {room.roomType}
                <StatusBadge kind="room" status={room.status} />
              </span>
            }
          />
        }
        sections={sections}
        dirty={dirty}
        problems={problemCount ? `${problemCount} ${problemCount === 1 ? "field needs" : "fields need"} attention` : undefined}
        actions={
          inactive ? (
            <ButtonLink href="/manage/rooms" variant="primary">Back to rooms</ButtonLink>
          ) : (
            <>
              <ButtonLink href="/manage/rooms" variant="ghost">Cancel</ButtonLink>
              <Button type="submit" variant="primary" loading={busy} loadingLabel="Saving…" disabled={!dirty}>Save changes</Button>
            </>
          )
        }
        dangerZone={
          <div className={styles.danger}>
            <h2 className={styles.dangerTitle}>Danger zone</h2>
            {inactive ? null : (
              <div className={styles.dangerRow}>
                <div>
                  <h3 className={styles.dangerHeading}>Deactivate this room</h3>
                  <p className={styles.dangerText}>
                    Guests can no longer find or book it, and it can&apos;t be edited or turned back on.{" "}
                    {lastStay ? `It has upcoming stays, so you can deactivate it once the night of ${formatDate(lastStay)} is over.` : "Possible only when no upcoming stays use it."}
                  </p>
                </div>
                <Button variant="secondary" onClick={() => setPending("deactivate")} disabled={busy || Boolean(lastStay)}>Deactivate room</Button>
              </div>
            )}
            <div className={styles.dangerRow}>
              <div>
                <h3 className={styles.dangerHeading}>Delete this room</h3>
                <p className={styles.dangerText}>Removes the room and its dates for good. Possible only when it has never been booked.</p>
              </div>
              <Button variant="secondary" onClick={() => setPending("delete")} disabled={busy}>Delete room</Button>
            </div>
          </div>
        }
      >
        {inactive ? (
          <Alert tone="info" title="This room is deactivated">
            Guests can&apos;t find or book it, and it can&apos;t be edited. You can still delete it if it has never been booked.
          </Alert>
        ) : null}

        {notice ? <Alert tone="warning" title="Some changes were saved">{notice}</Alert> : null}

        {showSummary && problemCount >= 2 ? (
          <div ref={summaryRef} tabIndex={-1} className={styles.summary}>
            <Alert tone="danger" title={`${problemCount} fields need attention`}>
              <ul className={styles.problemList}>
                {priceError ? <li><a href={`#${PRICE_ID}`}>{PRICE_LABEL}: {priceError}</a></li> : null}
                {rangeProblems.map((r) => (
                  <li key={r.key}>
                    <a href={`#range-${r.key}`}>New date range {ranges.indexOf(r) + 1}: {rangeErrors[r.key]?.start ?? rangeErrors[r.key]?.end}</a>
                  </li>
                ))}
              </ul>
            </Alert>
          </div>
        ) : null}

        {formError ? (
          <div ref={formErrorRef} tabIndex={-1} className={styles.summary}>
            <Alert tone="danger" title="The room couldn't be saved">{formError}</Alert>
          </div>
        ) : null}

        {/* Locked while saving: a failed range puts back the list as it was submitted. */}
        <fieldset disabled={busy} className={styles.fields}>
          <FormSection id="room" title="Room" description="The number and type stay as they were when the room was created.">
            <dl className={styles.summaryList}>
              <div><dt>Room</dt><dd>{room.roomNumber}</dd></div>
              <div><dt>Type</dt><dd>{room.roomType}</dd></div>
              {inactive ? (
                <>
                  <div><dt>Beds</dt><dd className="dg-tnum">{room.bedCount ?? "Not set"}</dd></div>
                  <div><dt>Most guests</dt><dd className="dg-tnum">{room.maxOccupancy}</dd></div>
                  <div><dt>Price per night</dt><dd className="dg-tnum">{formatMoney(room.basePriceMinor, room.currency)}</dd></div>
                </>
              ) : null}
            </dl>
          </FormSection>

          {inactive ? null : (
            <>
              <FormSection id="capacity" title="Beds and guests">
                <NumberStepper label="Beds" value={beds} onChange={(n) => { setBeds(n); setBedsTouched(true); }} min={1} />
                <NumberStepper label="Most guests" value={guests} onChange={setGuests} min={1} help="Adults and children together. Stays already booked keep their guests." />
              </FormSection>

              <FormSection id="price" title="Price">
                <TextField
                  id={PRICE_ID}
                  label={PRICE_LABEL}
                  name="price"
                  inputMode="decimal"
                  autoComplete="off"
                  className="dg-tnum"
                  help="Applies to open and blocked nights from today. Booked nights keep the price they were booked at."
                  value={price}
                  error={priceError}
                  // Not while empty: the error would push the page down mid-click. Save checks it.
                  onBlur={() => {
                    if (price.trim() && priceChanged) setPriceError(checkPrice(price));
                  }}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => {
                    setPrice(e.target.value);
                    if (priceError) setPriceError(checkPrice(e.target.value));
                  }}
                />
              </FormSection>
            </>
          )}

          <FormSection id="photos-section" title="Photos" description="Photos can only be added when a room is created. The first is the cover: use … on a photo, or right-click it, to make it the cover or move it.">
            {room.images.length ? (
              <ul className={styles.photos}>
                {room.images.map((image, i) => (
                  <li key={image.id} className={styles.photoItem} onContextMenu={openPhotoMenu}>
                    {/* Backend uploads come through the /uploads rewrite; next/image is not set up for them. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={image.url} alt={`Room ${room.roomNumber}, photo ${i + 1}`} loading="lazy" className={styles.photo} />
                    {room.images.length > 1 ? (
                      <span className={styles.photoBar}>
                        {i === 0 ? <Badge tone="info">Cover</Badge> : <span />}
                        <PhotoActions label={`photo ${i + 1}`} index={i} count={room.images.length} onMove={(to) => void movePhoto(i, to)} disabled={ordering || inactive} />
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.empty}>This room has no photos.</p>
            )}
          </FormSection>

          <FormSection
            id="dates"
            title="Bookable dates"
            description={inactive ? "The room's dates from today. They can't be changed while it's deactivated." : "Open the nights guests can book this room, from today onward. Booked nights can't be changed."}
          >
            <div className={styles.full}>
              {room.dateRanges.length ? (
                <ul className={styles.runs} aria-label="Dates this room has">
                  {room.dateRanges.map((run) => (
                    <li key={run.startDate} data-run={run.startDate} className={styles.run}>
                      <div className={styles.runInfo}>
                        <span className={`${styles.runDates} dg-tnum`}>{formatDateRange(run.startDate, run.endDate)}</span>
                        <span className={styles.runMeta}>
                          <StatusBadge kind="roomNight" status={run.status} />
                          <span className="dg-tnum">{countNights(run.nightCount)}</span>
                          {run.blockedReason ? <span>· {run.blockedReason}</span> : null}
                        </span>
                      </div>
                      {changeable(run) && !inactive ? (
                        <div className={styles.runActions}>
                          {run.status === "AVAILABLE" ? (
                            <Button variant="ghost" onClick={() => openRunDialog("block", run)} disabled={rangesDisabled}>
                              Block<span className="dg-sr-only"> {formatDateRange(run.startDate, run.endDate)}</span>
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              onClick={() => void unblockRun(run)}
                              loading={unblocking.has(runKey(run))}
                              loadingLabel="Unblocking…"
                              disabled={rangesDisabled}
                            >
                              Unblock<span className="dg-sr-only"> {formatDateRange(run.startDate, run.endDate)}</span>
                            </Button>
                          )}
                          <Button variant="ghost" onClick={() => openRunDialog("remove", run)} disabled={rangesDisabled}>
                            Remove<span className="dg-sr-only"> {formatDateRange(run.startDate, run.endDate)}</span>
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.empty}>No dates from today. Until you open some, guests can&apos;t book this room.</p>
              )}

              {inactive ? null : (
                <>
                  <h3 className={styles.subheading}>Open more dates</h3>
                  {ranges.length ? (
                    <ol className={styles.ranges}>
                      {ranges.map((r, i) => (
                        <li key={r.key} id={`range-${r.key}`} className={styles.range}>
                          <DateRangePicker
                            legend={`New date range ${i + 1}`}
                            startLabel="First night"
                            endLabel="Last night"
                            value={{ start: r.start, end: r.end }}
                            onChange={(next) => updateRange(r.key, next)}
                            errors={rangeErrors[r.key]}
                            className={styles.picker}
                          />
                          <IconButton icon="close" label={`Remove new date range ${i + 1}`} onClick={() => removeRange(r.key)} className={styles.remove} />
                        </li>
                      ))}
                    </ol>
                  ) : null}
                  <Button id="add-date-range" iconStart="plus" onClick={addRange}>Add date range</Button>
                </>
              )}
            </div>
          </FormSection>
        </fieldset>
      </ManagementFormLayout>

      <ConfirmDialog
        open={pending === "discard"}
        onCancel={closeDialog}
        onConfirm={() => {
          leaving.current = true;
          closeDialog();
          router.push("/manage/rooms");
        }}
        title="Discard your changes?"
        body="The changes and new dates you entered won't be saved."
        tone="destructive"
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
      />

      <ConfirmDialog
        open={pending === "remove"}
        onCancel={closeDialog}
        onConfirm={() => (dialogRun ? removeRun(dialogRun) : undefined)}
        title={dialogRun ? `Remove ${formatDateRange(dialogRun.startDate, dialogRun.endDate)}?` : ""}
        body={
          dialogRun
            ? `${dialogRun.status === "BLOCKED" ? `These ${countNights(dialogRun.nightCount)} and their block are removed` : `Guests won't be able to book these ${countNights(dialogRun.nightCount)}`}. You can open them again later, at the room's price then.`
            : ""
        }
        tone="destructive"
        confirmLabel="Remove dates"
        busyLabel="Removing…"
        error={dialogError}
      />

      <Dialog
        open={pending === "block"}
        onClose={() => {
          if (!blocking) closeDialog();
        }}
        dismissible={!blocking}
        size="sm"
        title={dialogRun ? `Block ${formatDateRange(dialogRun.startDate, dialogRun.endDate)}?` : ""}
        description="Guests can't book blocked nights. You can unblock them at any time."
        footer={
          <>
            <Button variant="ghost" onClick={closeDialog} disabled={blocking}>Cancel</Button>
            <Button variant="strong" loading={blocking} loadingLabel="Blocking…" onClick={() => (dialogRun ? void blockRun(dialogRun) : undefined)}>
              Block dates
            </Button>
          </>
        }
      >
        <TextArea
          id="block-reason"
          label="Reason"
          optional
          rows={3}
          maxLength={MAX_REASON}
          help="Only your hotel's staff see it, for example Renovation."
          value={reason}
          error={reasonError}
          onChange={(e) => {
            setReason(e.target.value);
            if (reasonError) setReasonError(undefined);
          }}
        />
        {dialogError ? <p role="alert" className={styles.dialogError}>{dialogError}</p> : null}
      </Dialog>

      <ConfirmDialog
        open={pending === "deactivate"}
        onCancel={closeDialog}
        onConfirm={deactivate}
        title={`Deactivate room ${room.roomNumber}?`}
        body={`Guests won't find or book it, and you won't be able to edit it or turn it back on.${dirty ? " Your unsaved changes will be lost." : ""}`}
        tone="destructive"
        confirmLabel="Deactivate room"
        busyLabel="Deactivating…"
        error={dialogError}
      />

      <ConfirmDialog
        open={pending === "delete"}
        onCancel={closeDialog}
        onConfirm={deleteRoom}
        title={`Delete room ${room.roomNumber}?`}
        body="This can't be undone. The room and all its open and blocked dates are removed."
        tone="destructive"
        confirmLabel="Delete room"
        busyLabel="Deleting…"
        confirmText={room.roomNumber}
        error={dialogError}
      />
    </>
  );
}

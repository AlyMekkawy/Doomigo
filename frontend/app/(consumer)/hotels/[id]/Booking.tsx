"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Alert, Button, ButtonLink, Card, Icon } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { cx } from "@/src/lib/cx";
import { formatDate, formatMoney } from "@/src/lib/format";
import { ageSelectId, focusCheckIn, roomName, ROOMS_REGION_ID } from "./Rooms";
import { guestsLabel, HOLD_MINUTES, nightsLabel, roomsLabel, signInHref, type Hotel, type Viewer } from "./stay";
import type { Stay } from "./useStay";
import styles from "./hotel.module.css";

type BookingAlert = { tone: "danger" | "warning" | "info"; title: string; body?: ReactNode };

const and = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/**
 * Focus the booking message that is on screen: the aside card on desktop, the line in the fixed bar on
 * phones (next to Reserve, so the page doesn't jump down to the inline card).
 */
function focusAlert() {
  requestAnimationFrame(() => {
    const shown = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.getClientRects().length > 0);
    (shown('[data-booking-alert="bar"]') ?? shown("[data-booking-alert]"))?.focus();
  });
}

/**
 * C-05 · Reserve (HTL-16, HTL-18): POST /hotel-bookings holds the chosen rooms for 10 minutes as one
 * Pending Payment reservation, then T-03 (review and policies) takes over. No confirmation here:
 * nothing is paid yet, and the hold simply expires if the traveler stops.
 */
export function useReserve(hotel: Hotel, stay: Stay) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  // The message belongs to the stay it was about: any change the user makes (dates, rooms, guests) clears it.
  const [shown, setShown] = useState<{ alert: BookingAlert; edits: number } | null>(null);
  const alert = shown && shown.edits === stay.edits ? shown.alert : null;
  const setAlert = (next: BookingAlert | null) => setShown(next && { alert: next, edits: stay.edits });

  function show(next: BookingAlert) {
    setAlert(next);
    focusAlert();
  }

  async function reserve() {
    if (!stay.committed) return focusCheckIn();
    if (stay.unresolvedCount) return; // rooms from the link are still being looked up (ReserveAction shows it)
    if (!stay.selection.length) {
      setAlert({ tone: "warning", title: "Choose at least one room" });
      return document.getElementById(ROOMS_REGION_ID)?.focus();
    }
    const missing = stay.selection.find((s) => s.childAges.includes(null));
    if (missing) {
      stay.setCheckAges(true);
      setAlert({ tone: "warning", title: "Choose each child's age", body: `Room ${missing.room.roomNumber} needs it.` });
      return requestAnimationFrame(() => document.getElementById(ageSelectId(missing.room.id, missing.childAges.indexOf(null)))?.focus());
    }
    // A room with an adult was taken out while another room holds only children (HTL-16).
    if (!stay.selection.some((s) => s.adults > 0)) {
      return show({ tone: "warning", title: "Add an adult to one of the rooms", body: "Each reservation needs at least one adult." });
    }

    setBusy(true);
    setAlert(null);
    try {
      const reservation = await api<{ id: string }>("/hotel-bookings", {
        method: "POST",
        body: {
          hotelId: hotel.id,
          checkInDate: stay.committed.start,
          checkOutDate: stay.committed.end,
          rooms: stay.selection.map((s) => ({ roomId: s.room.id, adults: s.adults, childAges: s.childAges })),
        },
      });
      router.push(`/book/hotel/${reservation.id}/review`); // stays busy while T-03 loads
    } catch (err) {
      setBusy(false);
      await explain(err);
    }
  }

  async function explain(err: unknown) {
    if (!(err instanceof ApiError)) return show({ tone: "danger", title: "We couldn't reserve the rooms", body: "Something went wrong. Please try again." });
    if (err.code === "NETWORK_ERROR") return show({ tone: "danger", title: "We couldn't reach Doomigo", body: "Check your connection and try again." });
    // A 404 on rooms.N.roomId: a chosen room was removed from the hotel (not the hotel itself).
    const roomGone = err.status === 404 && Object.keys(fieldErrors(err)).some((field) => /^rooms\.\d+\.roomId$/.test(field));
    if (err.code === "ROOMS_UNAVAILABLE" || roomGone) {
      // Nothing was held. Reload the rooms and drop the ones that aren't free any more.
      const why = roomGone ? "no longer available" : "just booked by someone else";
      const taken = await stay.recheck();
      if (taken === null) return show({ tone: "warning", title: `Some rooms were ${why}`, body: "We couldn't refresh the list. Try again in a moment." });
      // Every chosen room is still free: the hold failed for a moment (another hold has since ended).
      if (!taken.length) return show({ tone: "warning", title: "We couldn't hold your rooms just now", body: "They're still free. Reserve again in a moment." });
      const rooms = and(taken.map((n) => `Room ${n}`));
      return show({
        tone: "warning",
        title: `${rooms} ${taken.length === 1 ? "was" : "were"} ${why}`,
        body: `We've taken ${taken.length === 1 ? "it" : "them"} out of your stay. Check your rooms and reserve again.`,
      });
    }
    if (err.code === "CONFLICT") return show({ tone: "warning", title: "The hotel is busy right now", body: "Nothing was held. Try again in a moment." });
    if (err.code === "EMAIL_NOT_VERIFIED") {
      return show({
        tone: "warning",
        title: "Verify your email to book",
        body: (
          <>
            Open the link we emailed you, or <Link href="/verify-email">send a new link</Link>.
          </>
        ),
      });
    }
    if (err.status === 403) return show({ tone: "warning", title: "Only traveler accounts can book hotels" });
    if (err.status === 401) return router.push(signInHref(stay.href));
    if (err.status === 404) {
      router.refresh(); // the hotel was deactivated meanwhile: not-found.tsx takes over
      return show({ tone: "warning", title: "This hotel isn't available any more" });
    }
    if (err.code === "VALIDATION_FAILED") {
      const details = fieldErrors(err);
      const perRoom: Record<string, string> = {};
      const other: string[] = [];
      for (const [field, message] of Object.entries(details)) {
        const index = /^rooms\.(\d+)/.exec(field)?.[1];
        const room = index === undefined ? undefined : stay.selection[Number(index)];
        if (room) perRoom[room.room.id] = message;
        else other.push(message);
      }
      stay.setRoomErrors(perRoom);
      return show({
        tone: "danger",
        title: "Check your stay",
        body: other.length ? (
          <ul className={styles.alertList}>
            {other.map((message) => <li key={message}>{message}</li>)}
          </ul>
        ) : (
          "Fix the rooms marked under Who's staying, then reserve again."
        ),
      });
    }
    return show({ tone: "danger", title: "We couldn't reserve the rooms", body: "Something went wrong on our side. Please try again." });
  }

  return { busy, alert, reserve };
}

export type Reserve = ReturnType<typeof useReserve>;

/** The one primary action for this viewer and stay. */
function ReserveAction({ stay, viewer, reserve }: { stay: Stay; viewer: Viewer; reserve: Reserve }) {
  if (!stay.committed) {
    return <Button variant="primary" fullWidth iconStart="calendar" onClick={focusCheckIn}>Choose dates</Button>;
  }
  if (!viewer) return <ButtonLink variant="primary" fullWidth href={signInHref(stay.href)}>Sign in to reserve</ButtonLink>;
  if (viewer.role !== "TRAVELER") return <p className={styles.muted}>Only traveler accounts can book hotels.</p>;
  const checking = stay.unresolvedCount > 0;
  return (
    <Button
      variant="primary"
      fullWidth
      loading={reserve.busy || checking}
      loadingLabel={checking ? "Checking your rooms…" : "Reserving…"}
      onClick={reserve.reserve}
    >
      Reserve
    </Button>
  );
}

/**
 * The stay summary: dates, each chosen room with its guests and price for the stay, and the total
 * (the sum of the rooms' totals; the server prices the reservation again when it holds the rooms).
 * `inline`: the copy shown after the rooms on phones, where the aside is hidden and the mobile bar
 * holds the action.
 */
export function BookingCard({ stay, viewer, reserve, inline = false }: { stay: Stay; viewer: Viewer; reserve: Reserve; inline?: boolean }) {
  const Heading = inline ? "h3" : "h2";
  const guests = stay.selection.reduce((n, s) => n + s.adults + s.childAges.length, 0);
  return (
    <Card padding="standard" className={styles.booking}>
      <Heading className={styles.bookingTitle}>Your stay</Heading>
      {stay.committed ? (
        // Two single dates, not formatDateRange: Node and browsers space a formatted range differently,
        // which breaks hydration of this server-rendered card.
        <dl className={styles.bookingDates}>
          <div>
            <dt>Check-in</dt>
            <dd>{formatDate(stay.committed.start)}</dd>
          </div>
          <div>
            <dt>Check-out</dt>
            <dd>{formatDate(stay.committed.end)}</dd>
          </div>
          <div>
            <dt>Length</dt>
            <dd>{nightsLabel(stay.nights)}</dd>
          </div>
        </dl>
      ) : (
        <p className={styles.muted}>Choose your dates to see free rooms and prices.</p>
      )}
      {stay.selection.length && stay.currency ? (
        <>
          <ul className={styles.bookingRooms}>
            {stay.selection.map((s) => (
              <li key={s.room.id}>
                <span>
                  {roomName(s.room)}
                  <span className={styles.muted}>{guestsLabel(s.adults, s.childAges.length)}</span>
                </span>
                <span>{formatMoney(s.room.totalMinor, s.room.currency)}</span>
              </li>
            ))}
          </ul>
          <p className={styles.bookingTotal}>
            <span>
              Total
              <span className={styles.muted}>
                {roomsLabel(stay.selection.length)} · {guests} {guests === 1 ? "guest" : "guests"}
              </span>
            </span>
            <strong>{formatMoney(stay.totalMinor, stay.currency)}</strong>
          </p>
          <p className={styles.muted}>Reserve holds these rooms for {HOLD_MINUTES} minutes while you review and pay.</p>
        </>
      ) : stay.committed ? (
        <p className={styles.muted}>No rooms chosen yet.</p>
      ) : null}
      {reserve.alert ? (
        <div data-booking-alert tabIndex={-1} className={styles.alertFocus}>
          {/* Alert's own warning icon is a clock; a warning sign fits these messages better. */}
          <Alert tone={reserve.alert.tone} icon={reserve.alert.tone === "warning" ? "warning" : undefined} title={reserve.alert.title}>
            {reserve.alert.body}
          </Alert>
        </div>
      ) : null}
      {inline ? null : <ReserveAction stay={stay} viewer={viewer} reserve={reserve} />}
    </Card>
  );
}

/**
 * Phones: the total and the same one primary, fixed at the bottom (DetailLayout's mobileBar). A Reserve
 * message's title takes the total's place, next to the button; its details are in the stay card above.
 */
export function MobileBar({ stay, viewer, reserve }: { stay: Stay; viewer: Viewer; reserve: Reserve }) {
  if (reserve.alert) {
    return (
      <>
        <p data-booking-alert="bar" tabIndex={-1} className={cx(styles.barSummary, styles.barAlert, styles.alertFocus)}>
          <Icon name={reserve.alert.tone === "danger" ? "error" : "warning"} size={16} />
          <strong>{reserve.alert.title}</strong>
        </p>
        <div className={styles.barAction}>
          <ReserveAction stay={stay} viewer={viewer} reserve={reserve} />
        </div>
      </>
    );
  }
  return (
    <>
      <p className={styles.barSummary}>
        {stay.selection.length && stay.currency ? (
          <>
            <strong>{formatMoney(stay.totalMinor, stay.currency)}</strong>
            <span className={styles.muted}>
              {roomsLabel(stay.selection.length)} · {nightsLabel(stay.nights)}
            </span>
          </>
        ) : (
          <span className={styles.muted}>{stay.committed ? "Choose a room" : "Choose your dates"}</span>
        )}
      </p>
      <div className={styles.barAction}>
        <ReserveAction stay={stay} viewer={viewer} reserve={reserve} />
      </div>
    </>
  );
}

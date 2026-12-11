"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Badge, Button, Dialog, RouteName, SkeletonGroup, SkeletonText, StatusBadge } from "@/src/components/ui";
import { ApiError } from "@/src/lib/api";
import { formatDate, formatDateRange, formatLocalTime, formatMoney, formatTime } from "@/src/lib/format";
import { STATUS_DISPLAY } from "@/src/lib/status";
import {
  CABIN_LABELS,
  CANCELLED_BY_LABELS,
  DIRECTION_LABELS,
  PASSENGER_LABELS,
  providerNames,
  REFUND_LABELS,
  TYPE_LABELS,
} from "../domain/admin-booking.rules";
import type { AdminBookingRow, BookingDetail } from "../domain/admin-booking.types";
import styles from "./admin-bookings-view.module.css";

type Load = { id: string } & ({ detail: BookingDetail; error?: never } | { error: ApiError; detail?: never });

const when = (instant: string) => `${formatDate(instant, "UTC")} · ${formatTime(instant, "UTC")} UTC`;
const localWhen = (local: string) => `${formatDate(local)} · ${formatLocalTime(local)}`;

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.drawerItem}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export type BookingDrawerProps = {
  booking: AdminBookingRow | null;
  onClose: () => void;
  load: (row: AdminBookingRow) => Promise<BookingDetail>;
};

/** A7 right-hand drawer, read only: the list row at once, then the full booking (ACC-17). */
export function BookingDrawer({ booking, onClose, load }: BookingDrawerProps) {
  const [result, setResult] = useState<Load | null>(null);
  const [attempt, setAttempt] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  // A new open (or close) starts from the skeleton, not the last row's answer or error.
  const [loadedFor, setLoadedFor] = useState(booking);
  if (booking !== loadedFor) {
    setLoadedFor(booking);
    setResult(null);
  }

  useEffect(() => {
    if (!booking) return;
    let live = true;
    load(booking)
      .then((detail) => live && setResult({ id: booking.id, detail }))
      .catch((err: unknown) => {
        if (!live) return;
        const error = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again.");
        if (error.code !== "SESSION_EXPIRED") setResult({ id: booking.id, error });
      });
    return () => {
      live = false;
    };
  }, [booking, load, attempt]);

  const current = booking && result?.id === booking.id ? result : null;
  const detail = current?.detail;

  return (
    <Dialog
      open={Boolean(booking)}
      onClose={onClose}
      placement="right"
      size="md"
      title={booking ? (booking.reference ?? "Unconfirmed booking") : "Booking"}
      description={booking ? `${TYPE_LABELS[booking.type]} booking · ${providerNames(booking)}` : undefined}
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}
    >
      {booking ? (
        <div ref={bodyRef} tabIndex={-1} className={styles.drawerBody}>
          <dl className={styles.drawerGrid}>
            <Item label="Status"><StatusBadge kind="booking" status={booking.status} /></Item>
            <Item label="Total"><span className="dg-tnum">{formatMoney(booking.amount.totalMinor, booking.amount.currency)}</span></Item>
            <Item label="Traveler">
              {booking.user ? (
                <>
                  {booking.user.name}
                  <span className={styles.subLine}>{booking.user.email}</span>
                </>
              ) : (
                <span className={styles.muted}>Deleted user</span>
              )}
            </Item>
            <Item label="Booked">{when(booking.bookedAt)}</Item>
          </dl>

          {!current ? (
            <SkeletonGroup label="Loading the booking details">
              <SkeletonText lines={5} />
            </SkeletonGroup>
          ) : current.error ? (
            <Alert
              tone="danger"
              title="Couldn't load the booking details"
              action={
                current.error.status === 404 || current.error.status === 403 ? undefined : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setResult(null);
                      setAttempt((n) => n + 1);
                      // The button unmounts into the skeleton: keep focus inside the open drawer.
                      bodyRef.current?.focus();
                    }}
                  >
                    Try again
                  </Button>
                )
              }
            >
              {current.error.status === 404 ? "This booking no longer exists." : current.error.message}
            </Alert>
          ) : detail ? (
            <>
              {detail.type === "FLIGHT" ? (
                <>
                  <section aria-labelledby="drawer-flights" className={styles.drawerSection}>
                    <h3 id="drawer-flights" className={styles.drawerHeading}>Flights</h3>
                    <ul className={styles.plainList}>
                      {detail.segments.map((s) => (
                        <li key={`${s.direction}-${s.flightNumber}`} className={styles.segment}>
                          <span className={styles.segmentTop}>
                            <strong>{DIRECTION_LABELS[s.direction]}</strong>
                            <span className="dg-mono">{s.flightNumber}</span>
                            <span>{s.airline}</span>
                          </span>
                          <span><RouteName from={s.origin} to={s.destination} /></span>
                          <span className={styles.subLine}>
                            {localWhen(s.departureLocal)} → {localWhen(s.arrivalLocal)} (local times)
                          </span>
                          {s.cabinClass ? <span className={styles.subLine}>{CABIN_LABELS[s.cabinClass]}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </section>
                  <section aria-labelledby="drawer-passengers" className={styles.drawerSection}>
                    <h3 id="drawer-passengers" className={styles.drawerHeading}>Passengers</h3>
                    <ul className={styles.plainList}>
                      {detail.passengers.map((p, i) => (
                        <li key={i}>{p.fullName} <span className={styles.muted}>· {PASSENGER_LABELS[p.passengerType]}</span></li>
                      ))}
                    </ul>
                  </section>
                </>
              ) : (
                <section aria-labelledby="drawer-stay" className={styles.drawerSection}>
                  <h3 id="drawer-stay" className={styles.drawerHeading}>Stay</h3>
                  <dl className={styles.drawerGrid}>
                    <Item label="Hotel">{detail.hotelName}</Item>
                    <Item label="Dates">{formatDateRange(detail.checkInDate, detail.checkOutDate)}</Item>
                    <Item label="Nights"><span className="dg-tnum">{detail.nightCount}</span></Item>
                    <Item label="Guests"><span className="dg-tnum">{detail.guestCount}</span></Item>
                  </dl>
                  <ul className={styles.plainList}>
                    {detail.rooms.map((r) => (
                      <li key={r.roomNumber} className={styles.lineRow}>
                        <span>
                          Room {r.roomNumber} · {r.roomType}
                          <span className={styles.subLine}>
                            {r.adults} {r.adults === 1 ? "adult" : "adults"}
                            {r.children ? `, ${r.children} ${r.children === 1 ? "child" : "children"}` : ""}
                          </span>
                        </span>
                        {r.subtotalMinor !== null ? <span className="dg-tnum">{formatMoney(r.subtotalMinor, detail.price.currency)}</span> : null}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section aria-labelledby="drawer-payment" className={styles.drawerSection}>
                <h3 id="drawer-payment" className={styles.drawerHeading}>Price and payment</h3>
                {detail.type === "FLIGHT" && detail.priceLines.length ? (
                  <ul className={styles.plainList}>
                    {detail.priceLines.map((l, i) => (
                      <li key={i} className={styles.lineRow}>
                        <span>{l.label} × {l.quantity}</span>
                        <span className="dg-tnum">{formatMoney(l.totalMinor, detail.price.currency)}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <dl className={styles.drawerGrid}>
                  <Item label="Total"><span className="dg-tnum">{formatMoney(detail.price.totalMinor, detail.price.currency)}</span></Item>
                  <Item label="Payment">
                    {detail.paymentStatus && detail.paymentStatus in STATUS_DISPLAY.payment ? (
                      <StatusBadge kind="payment" status={detail.paymentStatus} />
                    ) : (
                      <span className={styles.muted}>No payment yet</span>
                    )}
                  </Item>
                  {detail.confirmedAt ? <Item label="Confirmed">{when(detail.confirmedAt)}</Item> : null}
                </dl>
              </section>

              {detail.cancelledAt || detail.refund ? (
                <section aria-labelledby="drawer-cancel" className={styles.drawerSection}>
                  <h3 id="drawer-cancel" className={styles.drawerHeading}>Cancellation and refund</h3>
                  <dl className={styles.drawerGrid}>
                    {detail.cancelledAt ? <Item label="Cancelled">{when(detail.cancelledAt)}</Item> : null}
                    {detail.cancelledBy ? <Item label="Cancelled by">{CANCELLED_BY_LABELS[detail.cancelledBy]}</Item> : null}
                    {detail.cancellationReason ? <Item label="Reason">{detail.cancellationReason}</Item> : null}
                    {detail.refundDueMinor !== null ? (
                      <Item label="Refund due"><span className="dg-tnum">{formatMoney(detail.refundDueMinor, detail.price.currency)}</span></Item>
                    ) : null}
                    {detail.refund ? (
                      <Item label="Refund">
                        <span className="dg-tnum">{formatMoney(detail.refund.amountMinor, detail.refund.currency)}</span>{" "}
                        <Badge tone={REFUND_LABELS[detail.refund.status].tone}>{REFUND_LABELS[detail.refund.status].label}</Badge>
                      </Item>
                    ) : null}
                  </dl>
                </section>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}

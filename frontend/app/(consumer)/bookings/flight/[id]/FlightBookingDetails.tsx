"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { EmptyState } from "@/src/components/brand";
import { DetailLayout, DetailSection, ErrorState, LoadingState, NoAccess, PageHeader } from "@/src/components/layouts";
import { Alert, Badge, Button, ButtonLink, Card, ConfirmDialog, Icon, RouteName, routeText, StatusBadge, buttonClassName, useAirports, useToast } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatLocalTime, formatMoney, formatTime } from "@/src/lib/format";
import { useSession } from "@/src/lib/session";
import { useViewerZone } from "@/src/lib/useViewerZone";
import {
  bagsLabel, beforeDeparture, BLOCK_LABEL, CABIN_LABEL, CANCELLED_BY_LABEL, DIRECTION_LABEL, plural, REFUND_LABEL, seatFor, TYPE_LABEL,
  type CancellationQuote, type FlightBooking, type SeatsView,
} from "./booking";
import styles from "./Flight.module.css";

const toError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong."));
const NOT_FOUND = (
  <EmptyState icon="search" headingLevel={1} title="We can't find that booking" description="Check the link, or look for it in your bookings." actions={<ButtonLink href="/bookings" variant="primary">My bookings</ButtonLink>} />
);

/** What the server page loaded (page.tsx): the booking and its seats (null if unavailable), or the error as plain data. */
export type FlightBookingInitial =
  | { booking: FlightBooking; seats: SeatsView | null }
  | { error: { status: number; code: string; message: string } };

/**
 * C-13 · One flight booking: passengers, seats, payment, e-ticket and the actions that fit its status. `bookingId` is null for a malformed URL.
 * Dynamic SSR + Client Components (docs/RENDERING.md): the server loads the booking; actions run here.
 */
export function FlightBookingDetails({ bookingId, initial }: { bookingId: string | null; initial: FlightBookingInitial | null }) {
  return <div className={styles.page}>{bookingId && initial ? <Loaded key={bookingId} bookingId={bookingId} initial={initial} /> : NOT_FOUND}</div>;
}

function Loaded({ bookingId, initial }: { bookingId: string; initial: FlightBookingInitial }) {
  const router = useRouter();
  const { user } = useSession();
  const [booking, setBooking] = useState<FlightBooking | null>("booking" in initial ? initial.booking : null);
  const [seats, setSeats] = useState<SeatsView | null>("booking" in initial ? initial.seats : null);
  const [error, setError] = useState<ApiError | null>(() => ("error" in initial ? new ApiError(initial.error.status, initial.error.code, initial.error.message) : null));
  const [version, setVersion] = useState(0);
  const traveler = user?.role === "TRAVELER";

  // The server loaded the booking and seats; these run after "Try again".
  useEffect(() => {
    if (version === 0) return;
    let live = true;
    api<FlightBooking>(`/flight-bookings/${bookingId}`)
      .then((b) => { if (live) { setBooking(b); setError(null); } })
      .catch((err: unknown) => {
        if (!live) return;
        const failure = toError(err);
        // Signed out (e.g. a link from an email): sign in and come back. SESSION_EXPIRED is redirected by api().
        if (failure.code === "UNAUTHENTICATED") return router.replace(`/sign-in?next=${encodeURIComponent(`/bookings/flight/${bookingId}`)}`);
        if (failure.code !== "SESSION_EXPIRED") setError(failure);
      });
    return () => { live = false; };
  }, [bookingId, version, router]);

  // Seats are the traveler's own to read (the endpoint refuses admins); without them the page just leaves the seat out.
  const status = booking?.status;
  useEffect(() => {
    if (version === 0 || !traveler || (status !== "CONFIRMED" && status !== "COMPLETED")) return;
    let live = true;
    api<SeatsView>(`/flight-bookings/${bookingId}/seats`).then((s) => { if (live) setSeats(s); }).catch(() => undefined);
    return () => { live = false; };
  }, [bookingId, traveler, status, version]);

  if (error?.status === 403) return <NoAccess title="This isn't your booking to open" description="Moderators see their airline's bookings from the manage area." />;
  if (error?.status === 404) return NOT_FOUND;
  if (!booking) {
    return error
      ? <ErrorState title="We couldn't load your booking" onRetry={() => { setError(null); setVersion((v) => v + 1); }} />
      : <LoadingState label="Loading your booking" />;
  }
  // A cancelled booking holds no seats, even ones read before it was cancelled.
  return <Details booking={booking} seats={booking.status === "CANCELLED" ? null : seats} traveler={traveler} onChange={setBooking} />;
}

function Details({ booking, seats, traveler, onChange }: { booking: FlightBooking; seats: SeatsView | null; traveler: boolean; onChange: (b: FlightBooking) => void }) {
  const { status, price, segments } = booking;
  const money = (minor: number) => formatMoney(minor, price.currency);
  const airports = useAirports();
  const first = segments[0].flight;
  const last = segments[segments.length - 1].flight;
  const title = `${routeText(airports, first.originAirportId, segments.length === 2 ? first.destinationAirportId : last.destinationAirportId)}${segments.length === 2 ? ", return" : ""}`;
  const ref = booking.bookingReference ?? "Not confirmed yet";
  const hasTicket = status === "CONFIRMED" || status === "COMPLETED";

  const { toast } = useToast();
  const zone = useViewerZone();
  // The dialog stays mounted once opened, so closing it returns focus to "Cancel booking".
  const [cancelling, setCancelling] = useState<{ quote: CancellationQuote; error?: string } | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [cancelNotice, setNotice] = useState<string | null>(null);
  const canCancel = traveler && status === "CONFIRMED";
  // The policy up front, so nobody has to start cancelling to learn what leaving costs.
  const [policy, setPolicy] = useState<CancellationQuote | null>(null);
  useEffect(() => {
    if (!canCancel) return;
    let live = true;
    api<CancellationQuote>(`/flight-bookings/${booking.id}/cancellation`).then((q) => live && setPolicy(q)).catch(() => undefined);
    return () => { live = false; };
  }, [canCancel, booking.id]);

  // After a cancel the button under the focus is gone: move focus to the message that replaced it.
  const wasCancelled = useRef(status === "CANCELLED");
  useEffect(() => {
    if (!wasCancelled.current && status === "CANCELLED") document.getElementById("booking-cancelled")?.focus();
    wasCancelled.current = status === "CANCELLED";
  }, [status]);

  async function openCancel() {
    setLoadingQuote(true);
    setNotice(null);
    try {
      const quote = await api<CancellationQuote>(`/flight-bookings/${booking.id}/cancellation`);
      setPolicy(quote);
      if (quote.cancellable) { setCancelling({ quote }); setDialogOpen(true); }
      else setNotice(quote.reason ? BLOCK_LABEL[quote.reason] : "This booking can't be cancelled.");
    } catch (err) {
      setNotice(toError(err).message);
    } finally {
      setLoadingQuote(false);
    }
  }

  async function confirmCancel() {
    if (!cancelling) return;
    try {
      const cancelled = await api<FlightBooking>(`/flight-bookings/${booking.id}/cancel`, { body: { confirm: true, expectedRefundMinor: cancelling.quote.refundMinor } });
      setDialogOpen(false);
      onChange(cancelled);
      const back = cancelling.quote.refundMinor;
      toast({ tone: "success", title: "Booking cancelled", description: back > 0 ? `${money(back)} is on its way to your card.` : "No refund was due under the airline's policy." });
    } catch (err) {
      const failure = toError(err);
      // The refund moved to another tier since it was shown: nothing was cancelled, show the new amount.
      const fresh = failure.code === "REFUND_CHANGED" ? (failure.details as { quote?: CancellationQuote } | undefined)?.quote : undefined;
      if (fresh) setCancelling({ quote: fresh, error: "The refund changed while you were looking. Check the new amount and confirm again." });
      else setCancelling({ quote: cancelling.quote, error: failure.message });
    }
  }

  const blocked = policy && !policy.cancellable ? (policy.reason ? BLOCK_LABEL[policy.reason] : "This booking can't be cancelled.") : null;
  const notice = cancelNotice ?? blocked;
  // With a change waiting, paying for it is the one thing to do: the e-ticket steps back.
  const changeDue = Boolean(booking.pendingChange && traveler);
  const actions = (
    <div className={styles.actions}>
      {status === "PENDING_PAYMENT" && traveler ? (
        <>
          <ButtonLink href={`/pay/flight/${booking.id}`} variant="primary">Continue to payment</ButtonLink>
          <p className={styles.note}>
            {booking.holdExpiresAt
              ? `We're holding these seats until ${formatTime(booking.holdExpiresAt, zone)}. Pay before then to keep them.`
              : "The seats are held for a short time. If you don't pay, they're released."}
          </p>
        </>
      ) : null}
      {hasTicket && traveler ? (
        // A plain link: the browser sends the session cookie and saves the PDF the API returns.
        <a className={buttonClassName({ variant: status === "CONFIRMED" && !changeDue ? "primary" : "secondary" })} href={`/api/flight-bookings/${booking.id}/e-ticket`} download>
          <Icon name="ticket" />Download e-ticket
        </a>
      ) : null}
      {status === "CONFIRMED" && traveler ? (
        <>
          <ButtonLink href={`/book/flight/${booking.id}/seats`} variant="secondary">Choose seats</ButtonLink>
          <ButtonLink href={`/bookings/flight/${booking.id}/change`} variant="secondary">Change flight</ButtonLink>
        </>
      ) : null}
      {canCancel && policy?.cancellable ? (
        <div className={styles.policy}>
          <p><strong>{policy.refundMinor > 0 ? `Cancel now: ${money(policy.refundMinor)} back` : "Cancel now: no refund"}</strong></p>
          {policy.policy.refundable && policy.policy.tiers.length ? (
            <ul className={styles.list} aria-label={`${policy.policy.airlineName ?? "Airline"} cancellation policy`}>
              {policy.policy.tiers.map((t) => (
                <li key={t.daysBeforeDeparture}>{`${beforeDeparture(t.daysBeforeDeparture)}: ${t.refundPercent}% back${t.flatFeeMinor ? `, minus ${money(t.flatFeeMinor)}` : ""}`}</li>
              ))}
            </ul>
          ) : <p className={styles.note}>The airline doesn&apos;t refund cancellations.</p>}
        </div>
      ) : null}
      {canCancel && !notice ? <Button variant="secondary" loading={loadingQuote} loadingLabel="Checking refund…" onClick={() => void openCancel()}>Cancel booking</Button> : null}
      {notice ? <Alert tone="warning" title="Can't cancel">{notice}</Alert> : null}
      <ButtonLink href="/bookings" variant="ghost">All bookings</ButtonLink>
    </div>
  );

  return (
    <>
      <DetailLayout
        header={
          <PageHeader
            breadcrumbs={[{ label: "My bookings", href: "/bookings" }, { label: ref }]}
            overline="Flight booking"
            title={title}
            meta={
              <span className={styles.badges}>
                <StatusBadge kind="booking" status={status} />
                {booking.paymentStatus && status !== "CANCELLED" ? <StatusBadge kind="payment" status={booking.paymentStatus} /> : null}
                <span>Reference {ref}</span>
              </span>
            }
          />
        }
        anchors={[{ id: "flights", label: "Flights" }, { id: "passengers", label: "Passengers" }, { id: "payment", label: "Payment" }]}
        aside={<Card className={styles.block}><h3>Actions</h3>{actions}</Card>}
      >
        {status === "CANCELLED" ? (
          <div id="booking-cancelled" tabIndex={-1} className={styles.focusable}>
            <Alert tone={booking.cancelledBy === "USER" ? "info" : "danger"} title={booking.cancelledBy ? CANCELLED_BY_LABEL[booking.cancelledBy] : "This booking was cancelled"}>
              {booking.cancelledAt ? `On ${formatDate(booking.cancelledAt, "UTC")}. ` : ""}{booking.cancellationReason ?? ""}
            </Alert>
          </div>
        ) : null}
        {status === "EXPIRED" ? <Alert tone="info" title="The hold ended">This booking wasn&apos;t paid in time, so the seats were released. Nothing was charged.</Alert> : null}
        {booking.pendingChange && traveler ? (
          <Alert
            tone="warning" title="A flight change is waiting for payment"
            action={<ButtonLink href={`/pay/flight-change/${booking.id}`} variant="strong">Pay {money(booking.pendingChange.amountDueMinor)}</ButtonLink>}
          >
            {booking.pendingChange.holdExpiresAt
              ? `Pay by ${formatTime(booking.pendingChange.holdExpiresAt, zone)} to switch your ${DIRECTION_LABEL[booking.pendingChange.direction].toLowerCase()} flight. Until then your booking stays as it is.`
              : `Pay to switch your ${DIRECTION_LABEL[booking.pendingChange.direction].toLowerCase()} flight. Until then your booking stays as it is.`}
          </Alert>
        ) : null}

        <DetailSection id="flights" title="Flights">
          {segments.map((s) => (
            <Card key={s.direction} className={styles.block}>
              <div className={styles.route}>
                <span className="dg-overline">{DIRECTION_LABEL[s.direction]}</span>
                <strong><RouteName from={s.flight.originAirportId} to={s.flight.destinationAirportId} /></strong>
                <span>{formatDate(s.flight.departure.local)} · {formatLocalTime(s.flight.departure.local)} → {formatLocalTime(s.flight.arrival.local)}</span>
                <span>{s.flight.airline.name} · {s.flight.flightNumber} · {CABIN_LABEL[s.cabin.cabinClass] ?? s.cabin.cabinClass}</span>
              </div>
            </Card>
          ))}
        </DetailSection>

        <DetailSection id="passengers" title="Passengers">
          {booking.passengers.map((p, i) => (
            <Card key={`${p.documentNumber}-${i}`} className={styles.block}>
              <h3>{p.fullName}</h3>
              <dl className={styles.rows}>
                <div><dt>Type</dt><dd>{TYPE_LABEL[p.passengerType]}</dd></div>
                {p.ticketNumber && status !== "CANCELLED" ? <div><dt>Ticket number</dt><dd>{p.ticketNumber}</dd></div> : null}
                {status === "CANCELLED" ? null : segments.map((s) => (
                  <div key={s.direction}>
                    <dt>Seat · {DIRECTION_LABEL[s.direction].toLowerCase()}</dt>
                    <dd>{p.passengerType === "INFANT" ? "No seat (travels on an adult's lap)" : seatFor(seats, i, s.direction) ?? (hasTicket ? "Not chosen" : "Not chosen yet")}</dd>
                  </div>
                ))}
                <div><dt>Extra bags</dt><dd>{bagsLabel(p.extraBags)}</dd></div>
              </dl>
            </Card>
          ))}
          <p className={styles.note}>{plural(booking.passengers.length, "passenger")}</p>
        </DetailSection>

        <DetailSection id="payment" title="Payment">
          <Card className={styles.block}>
            <p className={styles.total}><span>Total</span><strong>{money(price.totalMinor)}</strong></p>
            {booking.paymentStatus ? <p><StatusBadge kind="payment" status={booking.paymentStatus} /></p> : <p className={styles.note}>No payment has been made.</p>}
            {booking.refunds.map((r) => (
              <dl key={r.id} className={styles.rows}>
                <div><dt>Refund</dt><dd>{formatMoney(r.amountMinor, r.currency)}</dd></div>
                <div><dt>Refund status</dt><dd><Badge tone={r.status === "REFUNDED" ? "success" : r.status === "FAILED" ? "danger" : "info"}>{REFUND_LABEL[r.status]}</Badge></dd></div>
                {r.status === "FAILED" ? <div><dt>Why</dt><dd>{r.failureReason ?? "Contact support and quote your reference."}</dd></div> : null}
              </dl>
            ))}
            {status === "CANCELLED" && booking.refunds.length === 0 && booking.refundDueMinor === 0 ? <p className={styles.note}>No refund was due under the airline&apos;s policy.</p> : null}
          </Card>
        </DetailSection>
      </DetailLayout>

      {cancelling ? (
        <ConfirmDialog
          open={dialogOpen}
          tone="destructive"
          kicker={`Reference ${ref}`}
          title={`Cancel your ${title} booking?`}
          body={
            cancelling.quote.refundMinor > 0
              ? `The whole booking is cancelled and ${money(cancelling.quote.refundMinor)} goes back to your card. This can't be undone.`
              : "The whole booking is cancelled and you won't get a refund under the airline's policy. This can't be undone."
          }
          // The backend's order: the tier's percent of what was paid, then the flat fee off that.
          details={[
            { label: "You paid", value: money(cancelling.quote.paidMinor) },
            ...(cancelling.quote.flatFeeMinor
              ? [
                  { label: `${cancelling.quote.refundPercent}% of that`, value: money(Math.floor((cancelling.quote.paidMinor * cancelling.quote.refundPercent) / 100)) },
                  { label: "Less fee", value: `− ${money(cancelling.quote.flatFeeMinor)}` },
                ]
              : []),
            { label: "You get back", value: `${money(cancelling.quote.refundMinor)}${cancelling.quote.flatFeeMinor ? "" : ` (${cancelling.quote.refundPercent}%)`}` },
          ]}
          error={cancelling.error}
          confirmLabel="Cancel booking"
          cancelLabel="Keep booking"
          busyLabel="Cancelling…"
          onCancel={() => setDialogOpen(false)}
          onConfirm={confirmCancel}
        />
      ) : null}
    </>
  );
}

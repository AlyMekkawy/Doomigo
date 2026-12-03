"use client";

import { useEffect, useState } from "react";
import { EmptyState } from "@/src/components/brand";
import { DetailLayout, DetailSection, ErrorState, LoadingState, NoAccess, PageHeader } from "@/src/components/layouts";
import { Alert, Badge, Button, ButtonLink, Card, ConfirmDialog, Icon, StatusBadge, buttonClassName } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatLocalTime, formatMoney } from "@/src/lib/format";
import { useSession } from "@/src/lib/session";
import {
  bagsLabel, BLOCK_LABEL, CABIN_LABEL, CANCELLED_BY_LABEL, DIRECTION_LABEL, plural, REFUND_LABEL, seatFor, TYPE_LABEL,
  type CancellationQuote, type FlightBooking, type SeatsView,
} from "./booking";
import styles from "./Flight.module.css";

const toError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong."));
const NOT_FOUND = (
  <EmptyState icon="search" headingLevel={1} title="We can't find that booking" description="Check the link, or look for it in your bookings." actions={<ButtonLink href="/bookings" variant="primary">My bookings</ButtonLink>} />
);

/** C-13 · One flight booking: passengers, seats, payment, e-ticket and the actions that fit its status. `bookingId` is null for a malformed URL. */
export function FlightBookingDetails({ bookingId }: { bookingId: string | null }) {
  if (!bookingId) return <div className="dg-page">{NOT_FOUND}</div>;
  return <Loaded key={bookingId} bookingId={bookingId} />;
}

function Loaded({ bookingId }: { bookingId: string }) {
  const { user } = useSession();
  const [booking, setBooking] = useState<FlightBooking | null>(null);
  const [seats, setSeats] = useState<SeatsView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [version, setVersion] = useState(0);
  const traveler = user?.role === "TRAVELER";

  useEffect(() => {
    let live = true;
    api<FlightBooking>(`/flight-bookings/${bookingId}`)
      .then((b) => { if (live) { setBooking(b); setError(null); } })
      .catch((err: unknown) => { if (live) setError(toError(err)); });
    return () => { live = false; };
  }, [bookingId, version]);

  // Seats are the traveler's own to read (the endpoint refuses admins); without them the page just leaves the seat out.
  const status = booking?.status;
  useEffect(() => {
    if (!traveler || (status !== "CONFIRMED" && status !== "COMPLETED")) return;
    let live = true;
    api<SeatsView>(`/flight-bookings/${bookingId}/seats`).then((s) => { if (live) setSeats(s); }).catch(() => undefined);
    return () => { live = false; };
  }, [bookingId, traveler, status, version]);

  if (error?.status === 403) return <NoAccess title="This isn't your booking to open" description="Moderators see their airline's bookings from the manage area." />;
  if (error?.status === 404) return <div className="dg-page">{NOT_FOUND}</div>;
  if (!booking) {
    return error
      ? <ErrorState title="We couldn't load your booking" onRetry={() => { setError(null); setVersion((v) => v + 1); }} />
      : <LoadingState label="Loading your booking" />;
  }
  return <Details booking={booking} seats={seats} traveler={traveler} onChange={setBooking} />;
}

function Details({ booking, seats, traveler, onChange }: { booking: FlightBooking; seats: SeatsView | null; traveler: boolean; onChange: (b: FlightBooking) => void }) {
  const { status, price, segments } = booking;
  const money = (minor: number) => formatMoney(minor, price.currency);
  const first = segments[0].flight;
  const last = segments[segments.length - 1].flight;
  const title = `${first.originAirportId} ${segments.length === 2 ? "⇄" : "→"} ${segments.length === 2 ? first.destinationAirportId : last.destinationAirportId}`;
  const ref = booking.bookingReference ?? "Not confirmed yet";
  const hasTicket = status === "CONFIRMED" || status === "COMPLETED";

  const [cancelling, setCancelling] = useState<{ quote: CancellationQuote; error?: string } | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function openCancel() {
    setLoadingQuote(true);
    setNotice(null);
    try {
      const quote = await api<CancellationQuote>(`/flight-bookings/${booking.id}/cancellation`);
      if (quote.cancellable) setCancelling({ quote });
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
      onChange(await api<FlightBooking>(`/flight-bookings/${booking.id}/cancel`, { body: { confirm: true, expectedRefundMinor: cancelling.quote.refundMinor } }));
      setCancelling(null);
    } catch (err) {
      const failure = toError(err);
      // The refund moved to another tier since it was shown: nothing was cancelled, show the new amount.
      const fresh = failure.code === "REFUND_CHANGED" ? (failure.details as { quote?: CancellationQuote } | undefined)?.quote : undefined;
      if (fresh) setCancelling({ quote: fresh, error: "The refund changed while you were looking. Check the new amount and confirm again." });
      else setCancelling({ quote: cancelling.quote, error: failure.message });
    }
  }

  const actions = (
    <div className={styles.actions}>
      {status === "PENDING_PAYMENT" && traveler ? (
        <>
          <ButtonLink href={`/pay/flight/${booking.id}`} variant="primary">Continue to payment</ButtonLink>
          <p className={styles.note}>The seats are held for a short time. If you don&apos;t pay, they&apos;re released.</p>
        </>
      ) : null}
      {hasTicket && traveler ? (
        // A plain link: the browser sends the session cookie and saves the PDF the API returns.
        <a className={buttonClassName({ variant: status === "CONFIRMED" ? "primary" : "secondary" })} href={`/api/flight-bookings/${booking.id}/e-ticket`} download>
          <Icon name="ticket" />Download e-ticket
        </a>
      ) : null}
      {status === "CONFIRMED" && traveler ? (
        <>
          <ButtonLink href={`/bookings/flight/${booking.id}/seats`} variant="secondary">Choose seats</ButtonLink>
          <ButtonLink href={`/bookings/flight/${booking.id}/change`} variant="secondary">Change flight</ButtonLink>
          <Button variant="ghost" loading={loadingQuote} loadingLabel="Checking refund…" onClick={() => void openCancel()}>Cancel booking</Button>
        </>
      ) : null}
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
                {booking.paymentStatus ? <StatusBadge kind="payment" status={booking.paymentStatus} /> : null}
                <span>Reference {ref}</span>
              </span>
            }
          />
        }
        anchors={[{ id: "flights", label: "Flights" }, { id: "passengers", label: "Passengers" }, { id: "payment", label: "Payment" }]}
        aside={<Card className={styles.block}><h3>Actions</h3>{actions}</Card>}
      >
        {status === "CANCELLED" ? (
          <Alert tone="danger" title={booking.cancelledBy ? CANCELLED_BY_LABEL[booking.cancelledBy] : "This booking was cancelled"}>
            {booking.cancelledAt ? `On ${formatDate(booking.cancelledAt, "UTC")}. ` : ""}{booking.cancellationReason ?? ""}
          </Alert>
        ) : null}
        {status === "EXPIRED" ? <Alert tone="info" title="The hold ended">This booking wasn&apos;t paid in time, so the seats were released. Nothing was charged.</Alert> : null}
        {booking.pendingChange && traveler ? (
          <Alert
            tone="warning" title="A flight change is waiting for payment"
            action={<ButtonLink href={`/pay/flight-change/${booking.pendingChange.id}`} variant="secondary">Pay {money(booking.pendingChange.amountDueMinor)}</ButtonLink>}
          >
            Your booking stays as it is until the difference is paid.
          </Alert>
        ) : null}

        <DetailSection id="flights" title="Flights">
          {segments.map((s) => (
            <Card key={s.direction} className={styles.block}>
              <div className={styles.route}>
                <span className="dg-overline">{DIRECTION_LABEL[s.direction]}</span>
                <strong>{s.flight.originAirportId} → {s.flight.destinationAirportId}</strong>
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
                {p.ticketNumber ? <div><dt>Ticket number</dt><dd>{p.ticketNumber}</dd></div> : null}
                {segments.map((s) => (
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
          open
          tone="destructive"
          kicker={`Reference ${ref}`}
          title={`Cancel your ${title} booking?`}
          body={
            cancelling.quote.refundMinor > 0
              ? `The whole booking is cancelled and ${money(cancelling.quote.refundMinor)} goes back to your card. This can't be undone.`
              : "The whole booking is cancelled and you won't get a refund under the airline's policy. This can't be undone."
          }
          details={[
            { label: "You paid", value: money(cancelling.quote.paidMinor) },
            { label: "Refund", value: `${money(cancelling.quote.refundMinor)} (${cancelling.quote.refundPercent}%)` },
            ...(cancelling.quote.flatFeeMinor ? [{ label: "Fee", value: money(cancelling.quote.flatFeeMinor) }] : []),
          ]}
          error={cancelling.error}
          confirmLabel="Cancel booking"
          cancelLabel="Keep booking"
          busyLabel="Cancelling…"
          onCancel={() => setCancelling(null)}
          onConfirm={confirmCancel}
        />
      ) : null}
    </>
  );
}

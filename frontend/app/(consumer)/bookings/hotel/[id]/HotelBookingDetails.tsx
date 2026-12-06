"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { EmptyState } from "@/src/components/brand";
import { DetailLayout, DetailSection, ErrorState, LoadingState, NoAccess, PageHeader } from "@/src/components/layouts";
import {
  Alert, Badge, Button, ButtonLink, Card, ConfirmDialog, RadioGroup, StatusBadge, TextArea,
} from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { formatDate, formatDateRange, formatMoney } from "@/src/lib/format";
import { useSession } from "@/src/lib/session";
import {
  BLOCK_LABEL, CANCELLED_BY_LABEL, guestsLabel, MAX_REVIEW_LENGTH, plural, REFUND_LABEL, roomTypeLabel,
  type CancellationQuote, type HotelBooking, type Review,
} from "./booking";
import styles from "./Hotel.module.css";

const toError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong."));
const CRUMBS = (label: string) => [{ label: "My bookings", href: "/bookings" }, { label }];
const NOT_FOUND = (
  <EmptyState icon="search" headingLevel={1} title="We can't find that booking" description="Check the link, or look for it in your bookings." actions={<ButtonLink href="/bookings" variant="primary">My bookings</ButtonLink>} />
);

/** C-13 · One hotel booking: stay, rooms, payment and the actions that fit its status. `bookingId` is null for a malformed URL. */
export function HotelBookingDetails({ bookingId }: { bookingId: string | null }) {
  if (!bookingId) return <div className="dg-page">{NOT_FOUND}</div>;
  return <Loaded key={bookingId} bookingId={bookingId} />;
}

function Loaded({ bookingId }: { bookingId: string }) {
  const router = useRouter();
  const [booking, setBooking] = useState<HotelBooking | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    api<HotelBooking>(`/hotel-bookings/${bookingId}`)
      .then((b) => { if (live) { setBooking(b); setError(null); } })
      .catch((err: unknown) => {
        if (!live) return;
        const failure = toError(err);
        // Signed out (e.g. a link from an email): sign in and come back. SESSION_EXPIRED is redirected by api().
        if (failure.code === "UNAUTHENTICATED") return router.replace(`/sign-in?next=${encodeURIComponent(`/bookings/hotel/${bookingId}`)}`);
        if (failure.code !== "SESSION_EXPIRED") setError(failure);
      });
    return () => { live = false; };
  }, [bookingId, version, router]);

  if (error?.status === 403) return <NoAccess title="This isn't your booking to open" description="Moderators see reservations for their hotel from the manage area." />;
  if (error?.status === 404) return <div className="dg-page">{NOT_FOUND}</div>;
  if (!booking) {
    return error
      ? <ErrorState title="We couldn't load your booking" onRetry={() => { setError(null); setVersion((v) => v + 1); }} />
      : <LoadingState label="Loading your booking" />;
  }
  return <Details booking={booking} onChange={setBooking} />;
}

function Details({ booking, onChange }: { booking: HotelBooking; onChange: (b: HotelBooking) => void }) {
  const { user } = useSession();
  const isTraveler = user?.role === "TRAVELER";
  const { status, price, hotel } = booking;
  const money = (minor: number) => formatMoney(minor, price.currency);
  const name = hotel.name ?? "Your stay";
  const ref = booking.bookingReference ?? "Not confirmed yet";

  const [cancelling, setCancelling] = useState<{ quote: CancellationQuote; error?: string } | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);

  async function openCancel() {
    setLoadingQuote(true);
    setCancelNotice(null);
    try {
      const quote = await api<CancellationQuote>(`/hotel-bookings/${booking.id}/cancellation`);
      if (quote.cancellable) setCancelling({ quote });
      else setCancelNotice(quote.reason ? BLOCK_LABEL[quote.reason] : "This booking can't be cancelled.");
    } catch (err) {
      setCancelNotice(toError(err).message);
    } finally {
      setLoadingQuote(false);
    }
  }

  async function confirmCancel() {
    if (!cancelling) return;
    try {
      onChange(await api<HotelBooking>(`/hotel-bookings/${booking.id}/cancel`, { body: { confirm: true, expectedRefundMinor: cancelling.quote.refundMinor } }));
      setCancelling(null);
    } catch (err) {
      const failure = toError(err);
      // The refund moved to another tier since it was shown: nothing was cancelled, show the new amount.
      const fresh = failure.code === "REFUND_CHANGED" ? (failure.details as { quote?: CancellationQuote } | undefined)?.quote : undefined;
      if (fresh) return setCancelling({ quote: fresh, error: "The refund changed while you were looking. Check the new amount and confirm again." });
      if (failure.code === "CHECK_IN_REACHED" || failure.code === "INVALID_STATE_TRANSITION") {
        // Retrying can never work: close the dialog, say why, and show the booking as it is now.
        setCancelling(null);
        setCancelNotice(failure.code === "CHECK_IN_REACHED" ? BLOCK_LABEL.CHECK_IN_REACHED : "This booking changed since you opened it, so it can't be cancelled now.");
        api<HotelBooking>(`/hotel-bookings/${booking.id}`).then(onChange).catch(() => undefined);
        return;
      }
      setCancelling({ quote: cancelling.quote, error: failure.message });
    }
  }

  const canCancel = isTraveler && status === "CONFIRMED";
  const actions = (
    <div className={styles.actions}>
      {status === "PENDING_PAYMENT" && isTraveler ? (
        <>
          <ButtonLink href={`/pay/hotel/${booking.id}`} variant="primary">Continue to payment</ButtonLink>
          <p className={styles.note}>The rooms are held for a short time. If you don&apos;t pay, they&apos;re released.</p>
        </>
      ) : null}
      {canCancel ? <Button variant="secondary" loading={loadingQuote} loadingLabel="Checking refund…" onClick={() => void openCancel()}>Cancel booking</Button> : null}
      {cancelNotice ? <Alert tone="warning" title="Can't cancel">{cancelNotice}</Alert> : null}
      {hotel.id ? <ButtonLink href={`/hotels/${hotel.id}`} variant="ghost">View hotel</ButtonLink> : null}
      <ButtonLink href="/bookings" variant="ghost">All bookings</ButtonLink>
    </div>
  );

  return (
    <>
      <DetailLayout
        header={
          <PageHeader
            breadcrumbs={CRUMBS(ref)}
            overline="Hotel booking"
            title={name}
            meta={
              <span className={styles.badges}>
                <StatusBadge kind="booking" status={status} />
                {booking.paymentStatus ? <StatusBadge kind="payment" status={booking.paymentStatus} /> : null}
                <span>Reference {ref}</span>
              </span>
            }
          />
        }
        anchors={[{ id: "stay", label: "Stay" }, { id: "rooms", label: "Rooms" }, { id: "payment", label: "Payment" }, ...(status === "COMPLETED" ? [{ id: "review", label: "Review" }] : [])]}
        aside={<Card className={styles.block}><h3>Actions</h3>{actions}</Card>}
      >
        {status === "CANCELLED" ? (
          <Alert tone="danger" title={booking.cancelledBy ? CANCELLED_BY_LABEL[booking.cancelledBy] : "This booking was cancelled"}>
            {booking.cancelledAt ? `On ${formatDate(booking.cancelledAt, "UTC")}. ` : ""}{booking.cancellationReason ?? ""}
          </Alert>
        ) : null}
        {status === "EXPIRED" ? <Alert tone="info" title="The hold ended">This booking wasn&apos;t paid in time, so the rooms were released. Nothing was charged.</Alert> : null}

        <DetailSection id="stay" title="Stay">
          <dl className={styles.rows}>
            <div><dt>Check-in</dt><dd>{formatDate(booking.checkInDate)}</dd></div>
            <div><dt>Check-out</dt><dd>{formatDate(booking.checkOutDate)}</dd></div>
            <div><dt>Dates</dt><dd>{formatDateRange(booking.checkInDate, booking.checkOutDate)} · {plural(booking.nightCount, "night")}</dd></div>
            <div><dt>Guests</dt><dd>{plural(booking.guestCount, "guest")}</dd></div>
          </dl>
        </DetailSection>

        <DetailSection id="rooms" title="Rooms">
          {booking.rooms.map((r) => (
            <Card key={r.roomId} className={styles.block}>
              <h3>{roomTypeLabel(r.roomType)} · Room {r.roomNumber}</h3>
              <dl className={styles.rows}>
                <div><dt>Guests</dt><dd>{guestsLabel(r.adults, r.childAges)}</dd></div>
                <div><dt>Per night</dt><dd>{money(r.pricePerNightMinor)}</dd></div>
                <div><dt>{plural(booking.nightCount, "night")}</dt><dd>{money(r.subtotalMinor)}</dd></div>
              </dl>
            </Card>
          ))}
        </DetailSection>

        <DetailSection id="payment" title="Payment">
          <Card className={styles.block}>
            <p className={styles.total}><span>Total</span><strong>{money(price.totalMinor)}</strong></p>
            {booking.paymentStatus ? <p><StatusBadge kind="payment" status={booking.paymentStatus} /></p> : <p className={styles.note}>No payment has been made.</p>}
            {booking.refund ? (
              <dl className={styles.rows}>
                <div><dt>Refund</dt><dd>{formatMoney(booking.refund.amountMinor, booking.refund.currency)}</dd></div>
                <div><dt>Refund status</dt><dd><Badge tone={booking.refund.status === "REFUNDED" ? "success" : booking.refund.status === "FAILED" ? "danger" : "info"}>{REFUND_LABEL[booking.refund.status]}</Badge></dd></div>
              </dl>
            ) : status === "CANCELLED" && booking.refundDueMinor === 0 ? <p className={styles.note}>No refund was due under the hotel&apos;s policy.</p> : null}
            {booking.refund?.status === "FAILED" ? <Alert tone="danger" title="The refund didn't go through">{booking.refund.failureReason ?? "Contact support and quote your reference."}</Alert> : null}
          </Card>
        </DetailSection>

        {status === "COMPLETED" ? (
          <DetailSection id="review" title="Your review">
            {booking.review ? <ReviewView review={booking.review} /> : isTraveler ? <ReviewForm bookingId={booking.id} onSaved={(review) => onChange({ ...booking, review })} /> : null}
          </DetailSection>
        ) : null}
      </DetailLayout>

      {cancelling ? (
        <ConfirmDialog
          open
          tone="destructive"
          kicker={`Reference ${ref}`}
          title={`Cancel your stay at ${name}?`}
          body={
            cancelling.quote.refundMinor > 0
              ? `The whole booking is cancelled and ${money(cancelling.quote.refundMinor)} goes back to your card. This can't be undone.`
              : "The whole booking is cancelled and you won't get a refund under the hotel's policy. This can't be undone."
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

function ReviewView({ review }: { review: Review }) {
  return (
    <Card className={styles.block}>
      <h3>{review.rating} out of 5</h3>
      {review.text ? <p>{review.text}</p> : <p className={styles.note}>No written review.</p>}
      {review.isHidden ? <Alert tone="warning" title="This review is hidden">It was hidden after a report, so other travelers can&apos;t see it.</Alert> : null}
    </Card>
  );
}

function ReviewForm({ bookingId, onSaved }: { bookingId: string; onSaved: (review: Review) => void }) {
  const [rating, setRating] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!rating) return setErrors({ rating: "Choose a rating from 1 to 5." });
    setBusy(true);
    setErrors({});
    setNotice(null);
    try {
      onSaved(await api<Review>(`/hotel-bookings/${bookingId}/review`, { body: { rating: Number(rating), ...(text.trim() ? { text: text.trim() } : {}) } }));
    } catch (err) {
      const failure = toError(err);
      const fields = fieldErrors(failure);
      if (Object.keys(fields).length) setErrors(fields);
      else setNotice(failure.code === "REVIEW_ALREADY_EXISTS" ? "You've already reviewed this stay. Reload to see it." : failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.reviewForm} onSubmit={submit} noValidate>
      {notice ? <Alert tone="danger" title="We couldn't save your review">{notice}</Alert> : null}
      <RadioGroup
        legend="How was your stay?" value={rating} onChange={setRating}
        options={["5", "4", "3", "2", "1"].map((n) => ({ value: n, label: `${n} out of 5` }))}
      />
      {errors.rating ? <p role="alert" className={styles.note}>{errors.rating}</p> : null}
      <TextArea label="Tell others about it" optional hint={`Up to ${MAX_REVIEW_LENGTH} characters`} value={text} maxLength={MAX_REVIEW_LENGTH} error={errors.text} onChange={(e) => setText(e.target.value)} />
      <div><Button type="submit" variant="primary" loading={busy} loadingLabel="Saving…">Submit review</Button></div>
    </form>
  );
}

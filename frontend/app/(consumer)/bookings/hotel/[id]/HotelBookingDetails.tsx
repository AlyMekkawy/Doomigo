"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { EmptyState } from "@/src/components/brand";
import { DetailLayout, DetailSection, ErrorState, LoadingState, NoAccess, PageHeader } from "@/src/components/layouts";
import {
  Alert, Badge, Button, ButtonLink, Card, ConfirmDialog, RadioGroup, StatusBadge, TextArea, useToast,
} from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { formatDate, formatDateRange, formatMoney, formatTime } from "@/src/lib/format";
import { useSession } from "@/src/lib/session";
import { useViewerZone } from "@/src/lib/useViewerZone";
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

/** What the server page loaded (page.tsx): the booking, or the error as plain data. */
export type HotelBookingInitial = { booking: HotelBooking } | { error: { status: number; code: string; message: string } };

/**
 * C-13 · One hotel booking: stay, rooms, payment and the actions that fit its status. `bookingId` is null for a malformed URL.
 * Dynamic SSR + Client Components (docs/RENDERING.md): the server loads the booking; actions run here.
 */
export function HotelBookingDetails({ bookingId, initial }: { bookingId: string | null; initial: HotelBookingInitial | null }) {
  return <div className={styles.page}>{bookingId && initial ? <Loaded key={bookingId} bookingId={bookingId} initial={initial} /> : NOT_FOUND}</div>;
}

function Loaded({ bookingId, initial }: { bookingId: string; initial: HotelBookingInitial }) {
  const router = useRouter();
  const [booking, setBooking] = useState<HotelBooking | null>("booking" in initial ? initial.booking : null);
  const [error, setError] = useState<ApiError | null>(() => ("error" in initial ? new ApiError(initial.error.status, initial.error.code, initial.error.message) : null));
  const [version, setVersion] = useState(0);

  // The server loaded the booking; this runs after "Try again".
  useEffect(() => {
    if (version === 0) return;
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
  if (error?.status === 404) return NOT_FOUND;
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
  const zone = useViewerZone();
  const { status, price, hotel } = booking;
  const money = (minor: number) => formatMoney(minor, price.currency);
  const name = hotel.name ?? "Your stay";
  const ref = booking.bookingReference ?? "Not confirmed yet";

  const { toast } = useToast();
  // The dialog stays mounted once opened, so closing it returns focus to "Cancel booking".
  const [cancelling, setCancelling] = useState<{ quote: CancellationQuote; error?: string } | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);
  const canCancel = isTraveler && status === "CONFIRMED";
  // The policy up front, so nobody has to start cancelling to learn what leaving costs.
  const [policy, setPolicy] = useState<CancellationQuote | null>(null);
  useEffect(() => {
    if (!canCancel) return;
    let live = true;
    api<CancellationQuote>(`/hotel-bookings/${booking.id}/cancellation`).then((q) => live && setPolicy(q)).catch(() => undefined);
    return () => { live = false; };
  }, [canCancel, booking.id]);

  // After a cancel or a review the content under the focus is gone: move focus to what replaced it.
  const shown = useRef({ cancelled: status === "CANCELLED", reviewed: Boolean(booking.review) });
  useEffect(() => {
    const was = shown.current;
    if (!was.cancelled && status === "CANCELLED") document.getElementById("booking-cancelled")?.focus();
    if (!was.reviewed && booking.review) document.getElementById("your-review")?.focus();
    shown.current = { cancelled: status === "CANCELLED", reviewed: Boolean(booking.review) };
  }, [status, booking.review]);

  async function openCancel() {
    setLoadingQuote(true);
    setCancelNotice(null);
    try {
      const quote = await api<CancellationQuote>(`/hotel-bookings/${booking.id}/cancellation`);
      setPolicy(quote);
      if (quote.cancellable) { setCancelling({ quote }); setDialogOpen(true); }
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
      const cancelled = await api<HotelBooking>(`/hotel-bookings/${booking.id}/cancel`, { body: { confirm: true, expectedRefundMinor: cancelling.quote.refundMinor } });
      setDialogOpen(false);
      onChange(cancelled);
      const back = cancelled.refund?.amountMinor ?? cancelling.quote.refundMinor;
      toast({ tone: "success", title: "Booking cancelled", description: back > 0 ? `${money(back)} is on its way to your card.` : "No refund was due under the hotel's policy." });
    } catch (err) {
      const failure = toError(err);
      // The refund moved to another tier since it was shown: nothing was cancelled, show the new amount.
      const fresh = failure.code === "REFUND_CHANGED" ? (failure.details as { quote?: CancellationQuote } | undefined)?.quote : undefined;
      if (fresh) return setCancelling({ quote: fresh, error: "The refund changed while you were looking. Check the new amount and confirm again." });
      if (failure.code === "CHECK_IN_REACHED" || failure.code === "INVALID_STATE_TRANSITION") {
        // Retrying can never work: close the dialog, say why, and show the booking as it is now.
        setDialogOpen(false);
        setCancelNotice(failure.code === "CHECK_IN_REACHED" ? BLOCK_LABEL.CHECK_IN_REACHED : "This booking changed since you opened it, so it can't be cancelled now.");
        api<HotelBooking>(`/hotel-bookings/${booking.id}`).then(onChange).catch(() => undefined);
        return;
      }
      setCancelling({ quote: cancelling.quote, error: failure.message });
    }
  }

  const blocked = policy && !policy.cancellable ? (policy.reason ? BLOCK_LABEL[policy.reason] : "This booking can't be cancelled.") : null;
  const notice = cancelNotice ?? blocked;
  const actions = (
    <div className={styles.actions}>
      {status === "PENDING_PAYMENT" && isTraveler ? (
        <>
          <ButtonLink href={`/pay/hotel/${booking.id}`} variant="primary">Continue to payment</ButtonLink>
          <p className={styles.note}>
            {booking.holdExpiresAt
              ? `We're holding these rooms until ${formatTime(booking.holdExpiresAt, zone)}. Pay before then to keep them.`
              : "The rooms are held for a short time. If you don't pay, they're released."}
          </p>
        </>
      ) : null}
      {canCancel && policy?.cancellable ? (
        <div className={styles.policy}>
          <p><strong>{policy.refundMinor > 0 ? `Cancel now: ${money(policy.refundMinor)} back` : "Cancel now: no refund"}</strong></p>
          {policy.policy.refundable && policy.policy.tiers.length ? (
            <ul className={styles.list} aria-label={`${policy.policy.hotelName ?? "Hotel"} cancellation policy`}>
              {policy.policy.tiers.map((t) => (
                <li key={t.daysBeforeCheckIn}>{`${t.daysBeforeCheckIn}+ ${t.daysBeforeCheckIn === 1 ? "day" : "days"} before check-in: ${t.refundPercent}% back${t.flatFeeMinor ? `, minus ${money(t.flatFeeMinor)}` : ""}`}</li>
              ))}
            </ul>
          ) : <p className={styles.note}>The hotel doesn&apos;t refund cancellations.</p>}
        </div>
      ) : null}
      {canCancel && !notice ? <Button variant="secondary" loading={loadingQuote} loadingLabel="Checking refund…" onClick={() => void openCancel()}>Cancel booking</Button> : null}
      {notice ? <Alert tone="warning" title="Can't cancel">{notice}</Alert> : null}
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
          <div id="booking-cancelled" tabIndex={-1} className={styles.focusable}>
            <Alert tone={booking.cancelledBy === "USER" ? "info" : "danger"} title={booking.cancelledBy ? CANCELLED_BY_LABEL[booking.cancelledBy] : "This booking was cancelled"}>
              {booking.cancelledAt ? `On ${formatDate(booking.cancelledAt, "UTC")}. ` : ""}{booking.cancellationReason ?? ""}
            </Alert>
          </div>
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
            {booking.refund?.status === "FAILED" ? <Alert tone="danger" title="The refund didn't go through">{booking.refund.failureReason ? `${booking.refund.failureReason.replace(/\.?$/, ".")} ` : ""}Contact support and quote reference {ref}.</Alert> : null}
          </Card>
        </DetailSection>

        {status === "COMPLETED" ? (
          <DetailSection id="review" title="Your review">
            {booking.review ? (
              <ReviewView
                bookingId={booking.id}
                review={booking.review}
                canChange={isTraveler}
                onSaved={(review) => { onChange({ ...booking, review }); toast({ tone: "success", title: "Review updated" }); }}
                onDeleted={() => { onChange({ ...booking, review: null }); toast({ tone: "success", title: "Review deleted" }); }}
              />
            ) : isTraveler ? (
              <ReviewForm bookingId={booking.id} onSaved={(review) => { onChange({ ...booking, review }); toast({ tone: "success", title: "Review posted", description: "Thanks. Other travelers can read it on the hotel's page." }); }} />
            ) : null}
          </DetailSection>
        ) : null}
      </DetailLayout>

      {cancelling ? (
        <ConfirmDialog
          open={dialogOpen}
          tone="destructive"
          kicker={`Reference ${ref}`}
          title={`Cancel your stay at ${name}?`}
          body={
            cancelling.quote.refundMinor > 0
              ? `The whole booking is cancelled and ${money(cancelling.quote.refundMinor)} goes back to your card. This can't be undone.`
              : "The whole booking is cancelled and you won't get a refund under the hotel's policy. This can't be undone."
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

/** HTL-23: the traveler's review, which they can later edit or delete. A hidden one can't be edited. */
function ReviewView({ bookingId, review, canChange, onSaved, onDeleted }: { bookingId: string; review: Review; canChange: boolean; onSaved: (review: Review) => void; onDeleted: () => void }) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string>();

  if (editing) return <ReviewForm bookingId={bookingId} existing={review} onCancel={() => setEditing(false)} onSaved={(saved) => { setEditing(false); onSaved(saved); }} />;

  return (
    <Card id="your-review" tabIndex={-1} className={`${styles.block} ${styles.focusable}`}>
      <h3>{review.rating} out of 5</h3>
      {review.text ? <p>{review.text}</p> : <p className={styles.note}>No written review.</p>}
      {review.isHidden ? <Alert tone="warning" title="This review is hidden">It was hidden after a report, so other travelers can&apos;t see it.</Alert> : null}
      {canChange ? (
        <div className={styles.reviewActions}>
          {review.isHidden ? null : <Button variant="secondary" iconStart="pen" onClick={() => setEditing(true)}>Edit review</Button>}
          <Button variant="ghost" iconStart="trash" onClick={() => { setError(undefined); setConfirming(true); }}>Delete review</Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirming}
        tone="destructive"
        title="Delete your review?"
        body="Your rating and review are removed, and the hotel's average is recalculated. You can write a new one afterwards."
        confirmLabel="Delete review"
        cancelLabel="Keep review"
        busyLabel="Deleting…"
        error={error}
        onCancel={() => setConfirming(false)}
        onConfirm={async () => {
          try {
            await api(`/reviews/${review.id}`, { method: "DELETE" });
            setConfirming(false);
            onDeleted();
          } catch (err) {
            setError(toError(err).message);
          }
        }}
      />
    </Card>
  );
}

function ReviewForm({ bookingId, existing, onCancel, onSaved }: { bookingId: string; existing?: Review; onCancel?: () => void; onSaved: (review: Review) => void }) {
  const [rating, setRating] = useState(existing ? String(existing.rating) : "");
  const [text, setText] = useState(existing?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!rating) {
      setErrors({ rating: "Choose a rating from 1 to 5." });
      document.querySelector<HTMLInputElement>('input[name="rating"]')?.focus();
      return;
    }
    setBusy(true);
    setErrors({});
    setNotice(null);
    try {
      onSaved(existing
        ? await api<Review>(`/reviews/${existing.id}`, { method: "PATCH", body: { rating: Number(rating), text: text.trim() || null } })
        : await api<Review>(`/hotel-bookings/${bookingId}/review`, { body: { rating: Number(rating), ...(text.trim() ? { text: text.trim() } : {}) } }));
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
        legend="How was your stay?" name="rating" value={rating} error={errors.rating} onChange={(v) => { setRating(v); setErrors((e) => ({ ...e, rating: "" })); }}
        options={["5", "4", "3", "2", "1"].map((n) => ({ value: n, label: `${n} out of 5` }))}
      />
      <TextArea label="Tell others about it" optional hint={`Up to ${MAX_REVIEW_LENGTH} characters`} value={text} maxLength={MAX_REVIEW_LENGTH} error={errors.text} onChange={(e) => setText(e.target.value)} />
      <div className={styles.reviewActions}>
        <Button type="submit" variant="primary" loading={busy} loadingLabel="Saving…">{existing ? "Save review" : "Submit review"}</Button>
        {onCancel ? <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button> : null}
      </div>
    </form>
  );
}

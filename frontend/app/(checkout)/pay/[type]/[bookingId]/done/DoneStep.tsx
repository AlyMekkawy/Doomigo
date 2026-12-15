"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { PlaneLoader, Wingo } from "@/src/components/brand";
import { LoadingState } from "@/src/components/layouts";
import { TransactionShell } from "@/src/components/shells";
import { Button, ButtonLink, buttonClassName, Icon, routeText, StatusBadge, TicketCard, useAirports } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { cx } from "@/src/lib/cx";
import { formatDate, formatMoney } from "@/src/lib/format";
import {
  bookingKind, FAILED_GRACE_MS, outcomeOf, paymentType, POLL_FOR_MS, POLL_MS, SETTLED, tripSummary,
  type Booking, type BookingStatus, type Outcome, type PaymentView,
} from "../payment";
import { lastStep, NotFound, OutcomeHeading, StateScreen, STEPS } from "../shared";
import type { Target } from "../PayStep";
import styles from "../Pay.module.css";

type Snapshot = {
  outcome: Outcome;
  reference: string | null;
  failureReason: string | null;
  amount: string | null;
};

type BookingState = { status: BookingStatus; bookingReference: string | null };

/** The server's current word on this payment; without a payment id, on the booking itself. */
async function readState({ type, bookingId }: Target, paymentId: string | null): Promise<Snapshot | "not-found"> {
  if (!paymentId) {
    const booking = await api<BookingState & { pendingChange?: unknown }>(`/${bookingKind(type)}-bookings/${bookingId}`);
    // A flight change still waiting is unpaid, whatever the (confirmed) booking says.
    const outcome = type === "flight-change" && booking.pendingChange ? "waiting" : outcomeOf({ status: null, booking });
    return { outcome, reference: booking.bookingReference, failureReason: null, amount: null };
  }
  const payment = await api<PaymentView>(`/payments/${paymentId}`);
  // A payment for some other booking must never be shown as this one's.
  // shortcut: a change's payment names the change, not the booking, and no API reads a change by id, so
  // only its type is checked (the API still only shows the traveler their own); check the id if one appears.
  if ((type !== "flight-change" && payment.bookingId !== bookingId) || payment.bookingType !== paymentType(type)) return "not-found";
  // Only the payment is polled: reading the booking itself would expire an overdue hold at once, and
  // a payment made in its last seconds would be refunded while its webhook was still on the way.
  const { booking } = payment;
  return {
    outcome: outcomeOf({ status: payment.status, booking }),
    reference: booking?.bookingReference ?? null,
    failureReason: payment.failureReason,
    amount: formatMoney(payment.amountMinor, payment.currency.toUpperCase()).replace(" ", " "), // never split over two lines
  };
}

/** What was booked, for the ticket. Only read once confirmed: there is no hold left to expire. */
function BookedTrip({ type, bookingId }: Target) {
  const [data, setData] = useState<Booking["data"] | null>(null);
  const airports = useAirports();
  useEffect(() => {
    let live = true;
    api<Booking["data"]>(`/${type}-bookings/${bookingId}`)
      .then((found) => live && setData(found))
      .catch(() => undefined); // the ticket still has the reference and amount
    return () => {
      live = false;
    };
  }, [type, bookingId]);
  if (!data) return null;
  const trip = tripSummary({ type, data } as Booking, formatDate, (from, to) => routeText(airports, from, to));
  return (
    <>
      <p className={styles.trip}>{trip.title}</p>
      <p className={styles.meta}>{trip.meta}</p>
      <p className={styles.meta}>{trip.line}</p>
    </>
  );
}

/** T-04 · Done (PAY-01, FLT-23, HTL-17). `target` is null for a malformed URL. */
export function DoneStep({ target, paymentId }: { target: Target | null; paymentId: string | null }) {
  if (!target) return <NotFound type="flight" />;
  return <Watch key={`${target.type}/${target.bookingId}/${paymentId}`} type={target.type} bookingId={target.bookingId} paymentId={paymentId} />;
}

function Watch({ type, bookingId, paymentId }: Target & { paymentId: string | null }) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<Snapshot | "not-found" | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [round, setRound] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [stopped, setStopped] = useState(false);
  const here = `/pay/${type}/${bookingId}/done${paymentId ? `?payment=${paymentId}` : ""}`;

  // Stripe adds its client secret to the address after a redirect. Nothing here reads it.
  useEffect(() => {
    if (window.location.pathname + window.location.search !== here) window.history.replaceState(null, "", here);
  }, [here]);

  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    const began = Date.now();

    const poll = async () => {
      let settled = false;
      try {
        const next = await readState({ type, bookingId }, paymentId);
        if (!live) return;
        setSnapshot(next);
        setError(null);
        // Without a payment there is nothing to wait for.
        settled = next === "not-found" || !paymentId || SETTLED.has(next.outcome);
      } catch (err) {
        if (!live) return;
        const failure = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
        if (failure.code === "UNAUTHENTICATED") return router.replace(`/sign-in?next=${encodeURIComponent(here)}`);
        if (failure.code === "SESSION_EXPIRED") return;
        if (failure.status === 404 || failure.status === 403) {
          setSnapshot("not-found");
          settled = true;
        } else setError(failure); // a blip: keep polling
      }
      const spent = Date.now() - began;
      setElapsed(spent);
      if (settled || spent >= POLL_FOR_MS) return setStopped(true);
      timer = window.setTimeout(poll, POLL_MS);
    };
    poll();

    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [type, bookingId, paymentId, here, round, router]);

  const checkAgain = useCallback(() => {
    setStopped(false);
    setElapsed(0);
    setError(null);
    setRound((n) => n + 1);
  }, []);

  const steps = STEPS[type];
  const shell = (children: React.ReactNode) => (
    <TransactionShell steps={steps} current={lastStep(type)}>
      {children}
    </TransactionShell>
  );
  const kind = bookingKind(type);
  const change = type === "flight-change";
  const booking = `/bookings/${kind}/${bookingId}`;
  const pay = `/pay/${type}/${bookingId}`;
  const notMade = change ? "The change wasn't made: your booking stays on its current flight." : "The booking wasn't confirmed.";
  const search = change ? { href: booking, action: "View booking" } : kind === "flight" ? { href: "/flights", action: "Search flights" } : { href: "/hotels", action: "Search hotels" };

  if (snapshot === "not-found") return <NotFound type={type} />;
  if (!snapshot) {
    if (error && stopped) {
      return <StateScreen type={type} icon="error" title="We couldn't check your payment" description="Don't pay again until you've checked. Check your connection and try again." onRetry={checkAgain} />;
    }
    return shell(<LoadingState label="Checking your payment" />);
  }

  const { outcome, reference, amount, failureReason } = snapshot;

  if (outcome === "confirmed") {
    return shell(
      <div className={styles.done}>
        <div className={cx(styles.doneHead, styles.celebrate)} role="status">
          <Wingo mood="happy" size={140} />
          <h1 className={styles.doneTitle}>{change ? "Your flight is changed" : "Your booking is confirmed"}</h1>
          <p>We&apos;ve sent the details to your notifications.</p>
        </div>
        <TicketCard
          stub={
            <div className={styles.stub}>
              <span className="dg-overline">Booking reference</span>
              <strong className={`dg-mono ${styles.reference}`}>{reference ?? "In your bookings"}</strong>
            </div>
          }
        >
          <div className={styles.ticket}>
            <StatusBadge kind="booking" status="CONFIRMED" />
            <BookedTrip type={type} bookingId={bookingId} />
            {amount ? <p>Paid <strong className="dg-tnum">{amount}</strong></p> : null}
          </div>
        </TicketCard>
        <div className={cx(styles.actions, styles.celebrate)}>
          <ButtonLink href={booking} variant="primary">View booking</ButtonLink>
          {kind === "flight" ? (
            // A file download from the API, not a page: a plain link with the session cookie.
            <a className={buttonClassName({ variant: "secondary" })} href={`/api/flight-bookings/${bookingId}/e-ticket`} download>
              <Icon name="file" />
              Download e-ticket
            </a>
          ) : null}
          <ButtonLink href="/bookings" variant="ghost">My bookings</ButtonLink>
        </div>
      </div>,
    );
  }

  if (outcome === "refunding") {
    return (
      <StateScreen type={type} icon="hourglass" title="Your payment arrived after the hold ended"
        description={`${notMade} ${amount ? `Your ${amount}` : "Your payment"} is being refunded in full automatically, and we'll notify you.`} {...search} />
    );
  }
  if (outcome === "expired") {
    return (
      <StateScreen type={type} icon="hourglass" title="This hold has ended"
        description={`${notMade} If your card was charged, it's refunded in full automatically.`} {...search} />
    );
  }
  if (outcome === "cancelled") {
    return <StateScreen type={type} icon="close" title="This booking was cancelled" description="Open the booking to see the details and any refund." href={booking} action="View booking" />;
  }
  if (outcome === "failed" && (elapsed >= FAILED_GRACE_MS || stopped)) {
    return (
      <StateScreen type={type} icon="warning" title="Your payment didn't go through"
        description={`${failureReason ? `${failureReason.replace(/\.?$/, ".")} ` : ""}${change ? "Your flight isn't changed yet." : "Your booking isn't confirmed."} You can try again until the hold ends.`} href={pay} action="Try again" />
    );
  }

  if (!paymentId) {
    return <StateScreen type={type} icon="card" title="This booking isn't paid yet" description="We don't have a confirmation for it. If you've just paid, check your bookings and notifications before paying again." href={pay} action="Go to payment" />;
  }

  // Still no confirmation.
  if (!stopped) {
    return shell(
      <div className={styles.done}>
        <h1 className="dg-sr-only">Confirming your payment</h1>
        <PlaneLoader mascot={false} message={`${outcome === "confirming" ? "Your payment is being processed." : "Checking your payment with Stripe."} This can take up to a minute. Please don't pay again.`} />
      </div>,
    );
  }
  return shell(
    <div className={styles.done}>
      <div className={styles.doneHead}>
        <OutcomeHeading title="We haven't had confirmation yet" />
        <p>
          {outcome === "confirming"
            ? "Your payment is still being processed. Don't pay again."
            : "We haven't heard that a payment succeeded. If you completed it, don't pay again."}{" "}
          We&apos;ll notify you when your booking is confirmed.
        </p>
      </div>
      <div className={styles.actions}>
        <Button variant="primary" onClick={checkAgain}>Check again</Button>
        {outcome === "waiting" ? <ButtonLink href={pay} variant="ghost">Back to payment</ButtonLink> : <ButtonLink href="/bookings" variant="ghost">My bookings</ButtonLink>}
      </div>
    </div>,
  );
}

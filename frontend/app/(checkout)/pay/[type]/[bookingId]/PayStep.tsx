"use client";

import { useRouter } from "next/navigation";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
// The /pure entry only adds Stripe's script when loadStripe is first called, not on import.
import { loadStripe } from "@stripe/stripe-js/pure";
import type { Appearance, Stripe } from "@stripe/stripe-js";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { LoadingState, StepLayout } from "@/src/components/layouts";
import { TransactionShell, TransactionSummary } from "@/src/components/shells";
import { Alert, Button, ButtonLink, routeText, Skeleton, SkeletonGroup, useAirports } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatMoney, formatTime } from "@/src/lib/format";
import { HoldTimer, useHoldRemaining } from "./HoldTimer";
import { bookingKind, paymentType, tripSummary, type Booking, type FlightBooking, type HotelBooking, type PaymentView, type PayType, type StartedPayment } from "./payment";
import { lastStep, NotFound, StateScreen, STEPS } from "./shared";
import styles from "./Pay.module.css";

export type Target = { type: PayType; bookingId: string };

const FORM_ID = "payment-form";
const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const toError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong."));
const payPath = ({ type, bookingId }: Target) => `/pay/${type}/${bookingId}`;
const donePath = (target: Target, paymentId: string) => `${payPath(target)}/done?payment=${paymentId}`;
/** Where "back" goes from paying: the review step, or for a flight change its change page. */
const backTo = ({ type, bookingId }: Target) => (type === "flight-change" ? `/bookings/flight/${bookingId}/change` : `/book/${type}/${bookingId}/review`);

/** `accepted` is null when the booking exists but its policies don't (e.g. its hotel was removed). */
/** `payFor`: the id POST /api/payments takes, the booking's own or its pending change's. */
type Loaded = { booking: Booking; accepted: boolean | null; payFor: string };

/** Both requests answer 404 the same way, so which one failed tells a missing booking from missing policies. */
async function loadBooking({ type, bookingId }: Target): Promise<Loaded> {
  if (type === "flight-change") {
    const data = await api<FlightBooking>(`/flight-bookings/${bookingId}`);
    const change = data.pendingChange;
    // Without a pending change nothing is payable (it was paid, replaced or its hold ended). With one, its
    // hold, attempt and amount stand in for the booking's. Its policies were accepted when it was made.
    if (!change) return { booking: { type, data }, accepted: true, payFor: bookingId };
    const shown: FlightBooking = { ...data, status: "PENDING_PAYMENT", holdExpiresAt: change.holdExpiresAt, paymentStatus: change.paymentStatus, price: { currency: change.currency, totalMinor: change.amountDueMinor } };
    return { booking: { type, data: shown }, accepted: true, payFor: change.id };
  }
  const [found, policies] = await Promise.allSettled([
    api<FlightBooking | HotelBooking>(`/${type}-bookings/${bookingId}`),
    api<{ accepted: boolean }>(`/bookings/${type}/${bookingId}/policies`),
  ]);
  if (found.status === "rejected") throw found.reason;
  const booking = { type, data: found.value } as Booking;
  if (policies.status === "fulfilled") return { booking, accepted: policies.value.accepted, payFor: bookingId };
  // A paid, cancelled or expired booking is shown without them.
  const missing = policies.reason instanceof ApiError && policies.reason.status === 404;
  if (missing || booking.data.status !== "PENDING_PAYMENT") return { booking, accepted: null, payFor: bookingId };
  throw policies.reason;
}

type Started =
  | { kind: "ready"; payment: StartedPayment; stripe: Stripe }
  | { kind: "processing"; paymentId: string } // Stripe already has this payment: go and watch it
  | { kind: "error"; error: ApiError; earlier: boolean }; // earlier: another attempt was open, and may have taken money

/** Another tab (or a double start) created an attempt at the same moment; nothing says it was paid. */
const openElsewhere = () => new ApiError(409, "PAYMENT_OPEN_ELSEWHERE", "Payment was opened somewhere else.");

async function createPayment({ type }: Target, payFor: string, onEarlier: () => void): Promise<StartedPayment | { processing: string }> {
  try {
    return await api<StartedPayment>("/payments", { body: { bookingType: paymentType(type), bookingId: payFor } });
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== "PAYMENT_IN_PROGRESS") throw err;
    onEarlier();
    // An earlier attempt is still open (e.g. the page was reloaded): replace it.
    const raw = (err.details as { paymentId?: string | string[] } | undefined)?.paymentId;
    const open = Array.isArray(raw) ? raw[0] : raw;
    if (!open) throw openElsewhere();
    try {
      return await api<StartedPayment>(`/payments/${open}/retry`, { method: "POST" });
    } catch (retryError) {
      const refused = retryError instanceof ApiError && (retryError.code === "PAYMENT_IN_PROGRESS" || retryError.code === "INVALID_STATE_TRANSITION");
      if (!refused) throw retryError;
      // The backend never charges twice. Either this payment went through (or is being processed), the
      // booking is no longer payable, or another tab replaced it first: the payment itself says which.
      const payment = await api<PaymentView>(`/payments/${open}`);
      if (payment.status === "SUCCEEDED" || payment.status === "PROCESSING") return { processing: open };
      if (payment.booking?.status !== "PENDING_PAYMENT") throw retryError;
      throw openElsewhere();
    }
  }
}

async function startOnce(target: Target, payFor: string): Promise<Started> {
  let earlier = false;
  try {
    const result = await createPayment(target, payFor, () => {
      earlier = true;
    });
    if ("processing" in result) return { kind: "processing", paymentId: result.processing };
    earlier = false; // the backend cancelled any earlier attempt before creating this one
    if (!result.publishableKey) return { kind: "error", error: new ApiError(503, "PAYMENTS_UNAVAILABLE", "Payments are not configured."), earlier };
    const stripe = await loadStripe(result.publishableKey).catch(() => null);
    if (!stripe) return { kind: "error", error: new ApiError(0, "CARD_FORM_UNAVAILABLE", "Stripe's card form didn't load."), earlier };
    return { kind: "ready", payment: result, stripe };
  } catch (err) {
    return { kind: "error", error: toError(err), earlier };
  }
}

// One request per booking at a time: React runs effects twice in development, and two starts would
// cancel each other's attempt.
const starting = new Map<string, Promise<Started>>();
function startPayment(target: Target, payFor: string): Promise<Started> {
  const key = payPath(target);
  let pending = starting.get(key);
  if (!pending) {
    pending = startOnce(target, payFor).finally(() => starting.delete(key));
    starting.set(key, pending);
  }
  return pending;
}

/** Stripe draws the card fields in its own frame, so it gets our token values, not our CSS. */
function appearance(): Appearance {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim();
  const border = `1px solid ${token("--dg-border-control")}`;
  return {
    theme: "stripe",
    // Our web font is self-hosted and can't be loaded in Stripe's frame, so this is the stack's fallback.
    rules: {
      ".Input": { border, boxShadow: "none", padding: "12px" },
      ".Input:focus": { border, boxShadow: "none", outline: `3px solid ${token("--dg-focus")}`, outlineOffset: "2px" },
      ".Input--invalid": { border: `1px solid ${token("--dg-danger-fg")}`, boxShadow: "none" },
      ".Label": { fontSize: "14px", fontWeight: "600" },
      ".Tab": { border, boxShadow: "none" },
    },
    variables: {
      fontFamily: '"Helvetica Neue", Arial, system-ui, sans-serif',
      fontSizeBase: "16px",
      colorPrimary: token("--dg-focus"),
      colorBackground: token("--dg-color-surface"),
      colorText: token("--dg-text-primary"),
      colorTextSecondary: token("--dg-text-secondary"),
      colorDanger: token("--dg-danger-fg"),
      borderRadius: token("--dg-radius-md"),
    },
  };
}

function Shell({ type, children }: { type: PayType; children: ReactNode }) {
  return (
    <TransactionShell steps={STEPS[type]} current={lastStep(type)}>
      {children}
    </TransactionShell>
  );
}

function Expired({ type, bookingId }: Target) {
  const flight = bookingKind(type) === "flight";
  // The form (and its timer) just vanished: move focus to the new content so it's read out.
  useEffect(() => {
    document.getElementById("main")?.focus();
  }, []);
  if (type === "flight-change") {
    return (
      <StateScreen
        type={type}
        icon="hourglass"
        title="This hold has ended"
        description="The new seats are no longer held, so your booking stays on its current flight. If a payment did go through, it's refunded in full automatically."
        href={`/bookings/flight/${bookingId}`}
        action="View booking"
      />
    );
  }
  return (
    <StateScreen
      type={type}
      icon="hourglass"
      title="This hold has ended"
      description={`Your ${flight ? "seats" : "rooms"} are no longer held, so this booking can't be paid. If a payment did go through, it's refunded in full automatically.`}
      href={flight ? "/flights" : "/hotels"}
      action={flight ? "Search flights" : "Search hotels"}
    />
  );
}

/** T-04 · Pay (PAY-01). `target` is null for a malformed URL. */
export function PayStep({ target }: { target: Target | null }) {
  if (!target) return <NotFound type="flight" />;
  return <LoadedPay key={payPath(target)} type={target.type} bookingId={target.bookingId} />;
}

function LoadedPay({ type, bookingId }: Target) {
  const router = useRouter();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [version, setVersion] = useState(0);
  const [started, setStarted] = useState<Started | null>(null);
  const [attempt, setAttempt] = useState(0);
  // At zero the hold timer asks for a reload every few seconds. Restarting one that is still running
  // would discard its answer forever on a slow connection, so that ask is skipped.
  const loading = useRef(false);
  const reload = useCallback(() => {
    if (!loading.current) setVersion((v) => v + 1);
  }, []);
  const signIn = useCallback(() => router.replace(`/sign-in?next=${encodeURIComponent(payPath({ type, bookingId }))}`), [router, type, bookingId]);

  // The booking, re-read when the hold runs out. This never creates a payment.
  useEffect(() => {
    let live = true;
    loading.current = true;
    loadBooking({ type, bookingId })
      .finally(() => {
        if (live) loading.current = false;
      })
      .then((result) => {
        if (!live) return;
        setLoaded(result);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!live) return;
        const error = toError(err);
        if (error.code === "UNAUTHENTICATED") return signIn();
        if (error.code !== "SESSION_EXPIRED") setLoadError(error);
      });
    return () => {
      live = false;
    };
  }, [type, bookingId, version, signIn]);

  // A payment is only created for a held booking whose policies are accepted (PAY-02).
  const payFor = loaded?.booking.data.status === "PENDING_PAYMENT" && loaded.accepted ? loaded.payFor : null;
  useEffect(() => {
    if (!payFor) return;
    let live = true;
    startPayment({ type, bookingId }, payFor).then((result) => {
      if (!live) return;
      if (result.kind === "processing") return router.replace(donePath({ type, bookingId }, result.paymentId));
      if (result.kind === "error") {
        const { code } = result.error;
        if (code === "UNAUTHENTICATED") return signIn();
        if (code === "SESSION_EXPIRED") return;
        // The booking changed under us: re-read it and show what it is now. If it still looks payable,
        // the error is shown with a retry instead of waiting here forever.
        if (code === "INVALID_STATE_TRANSITION" || code === "NOT_FOUND") {
          loadBooking({ type, bookingId })
            .then((now) => live && setLoaded(now))
            .catch((err: unknown) => live && setLoadError(toError(err)))
            .finally(() => live && setStarted(result));
          return;
        }
      }
      setStarted(result);
    });
    return () => {
      live = false;
    };
  }, [payFor, type, bookingId, attempt, router, signIn]);

  const tryAgain = () => {
    setStarted(null);
    setAttempt((n) => n + 1);
  };

  if (loadError?.status === 404) return <NotFound type={type} />;
  if (!loaded) {
    if (!loadError) return <Shell type={type}><LoadingState label="Loading your booking" /></Shell>;
    return (
      <StateScreen
        type={type}
        icon="error"
        title="We couldn't load your booking"
        description={loadError.code === "NETWORK_ERROR" ? loadError.message : "Please try again in a moment."}
        onRetry={() => {
          setLoadError(null);
          reload();
        }}
      />
    );
  }

  const { status } = loaded.booking.data;
  const kind = bookingKind(type);
  const review = backTo({ type, bookingId });
  if (status === "EXPIRED") return <Expired type={type} bookingId={bookingId} />;
  if (status !== "PENDING_PAYMENT") {
    const cancelled = status === "CANCELLED";
    // A confirmed booking with no pending change: the change was paid, replaced or its hold ended.
    const noChange = type === "flight-change" && !cancelled;
    return (
      <StateScreen
        type={type}
        icon={cancelled ? "close" : noChange ? "info" : "success"}
        title={cancelled ? "This booking was cancelled" : noChange ? "No change is waiting for payment" : "This booking is already paid"}
        description={
          cancelled ? "There's nothing to pay. Open the booking for the details."
          : noChange ? "It was paid, replaced by another change, or its hold ended. Open the booking to see which flight it's on."
          : "There's nothing more to pay. Open the booking for your reference and details."
        }
        href={`/bookings/${kind}/${bookingId}`}
        action="View booking"
      />
    );
  }
  if (loaded.accepted === null) {
    return (
      <StateScreen
        type={type}
        icon="error"
        title="This booking can't be paid"
        description={`Its ${kind === "flight" ? "airline" : "hotel"} is no longer available, so its policies can't be shown. The hold ends on its own.`}
        href={kind === "flight" ? "/flights" : "/hotels"}
        action={kind === "flight" ? "Search flights" : "Search hotels"}
      />
    );
  }
  const acceptFirst = <StateScreen type={type} icon="file" title="Accept the policies first" description="Review your booking and accept the provider's policies before paying." href={review} action="Review booking" />;
  if (!loaded.accepted) return acceptFirst;

  if (!started) {
    return (
      <Shell type={type}>
        <SkeletonGroup label="Preparing secure payment" className={styles.preparing}>
          <h1 className={styles.doneTitle}>Pay for your booking</h1>
          <Skeleton height={48} radius="md" />
          <Skeleton height={48} radius="md" />
          <Skeleton height={48} radius="md" />
        </SkeletonGroup>
      </Shell>
    );
  }

  if (started.kind === "error") {
    const { code } = started.error;
    if (code === "HOLD_EXPIRED") return <Expired type={type} bookingId={bookingId} />;
    if (code === "POLICIES_NOT_ACCEPTED") return acceptFirst;
    if (code === "EMAIL_NOT_VERIFIED") {
      return <StateScreen type={type} icon="lock" title="Verify your email to pay" description="Open the link we emailed you, or send yourself a new one, then come back to this page. Your hold keeps running." href="/verify-email" action="Verify email" backHref={review} />;
    }
    if (code === "PAYMENT_OPEN_ELSEWHERE") {
      return <StateScreen type={type} icon="card" title="Payment is open in another tab" description="Finish paying there. If you've closed that tab, try again to pay here." onRetry={tryAgain} backHref={review} />;
    }
    // "Not charged" is only certain when no earlier attempt exists, or a new one just replaced it. Otherwise
    // trying again is still safe: the backend never starts a payment beside one that may have gone through.
    const charged =
      (loaded.booking.data.paymentStatus === null && !started.earlier) || code === "CARD_FORM_UNAVAILABLE"
        ? "Nothing has been charged."
        : "If an earlier payment went through, you won't be charged again.";
    if (code === "PAYMENTS_UNAVAILABLE") {
      return <StateScreen type={type} icon="card" title="Payments aren't available right now" description={`${charged} Please try again later.`} href={review} action={type === "flight-change" ? "Back to your change" : "Back to review"} />;
    }
    const [title, advice] =
      code === "CARD_FORM_UNAVAILABLE"
        ? ["The card form didn't load", "Check your connection and any content blocker, then try again."]
        : code === "PAYMENT_PROVIDER_ERROR"
          ? ["Our payment provider isn't responding", "Try again in a moment."]
          : ["We couldn't start the payment", code === "NETWORK_ERROR" ? "Check your connection, then try again." : "Try again in a moment."];
    return <StateScreen type={type} icon="error" title={title} description={`${charged} ${advice}`} onRetry={tryAgain} backHref={review} />;
  }

  if (started.kind !== "ready") return null; // "processing" has already navigated away
  return (
    <Elements key={started.payment.clientSecret} stripe={started.stripe} options={{ clientSecret: started.payment.clientSecret, appearance: appearance() }}>
      <PayForm target={{ type, bookingId }} booking={loaded.booking} payment={started.payment} onRecheck={reload} onReload={tryAgain} />
    </Elements>
  );
}

type Notice = { tone: "danger" | "warning"; title: string; body: string; check?: boolean };

function PayForm({ target, booking, payment, onRecheck, onReload }: { target: Target; booking: Booking; payment: StartedPayment; onRecheck: () => void; onReload: () => void }) {
  const router = useRouter();
  const stripe = useStripe();
  const elements = useElements();
  const airports = useAirports();
  const what = bookingKind(target.type) === "flight" ? "seats" : "rooms";
  const [ready, setReady] = useState(false);
  const [formFailed, setFormFailed] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  // A StateScreen shown before this form (then Try again) named the tab after its problem.
  useEffect(() => {
    document.title = "Payment | Doomigo";
  }, []);
  // Re-reading the booking expires an overdue hold at once. While a payment may be going through, that
  // could refund one made in time, so wait for it, or watch the payment when its result is unknown.
  const remaining = useHoldRemaining(payment.holdExpiresAt, () => {
    if (submitting.current) return;
    if (notice?.check) router.replace(donePath(target, payment.id));
    else onRecheck();
  });

  const amount = formatMoney(payment.amountMinor, payment.currency.toUpperCase());
  const trip = tripSummary(booking, formatDate, (from, to) => routeText(airports, from, to));
  const until = formatTime(payment.holdExpiresAt, viewerZone());
  const review = backTo(target);

  /** The result is unknown, so nothing here may claim the card wasn't charged. */
  const unknown: Notice = {
    tone: "warning",
    title: "We couldn't confirm whether your payment went through.",
    body: "Check the payment status first. Trying again uses the same payment, so you can't be charged twice.",
    check: true,
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !stripe || !elements || !ready || remaining <= 0) return;
    submitting.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const { error } = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: window.location.origin + donePath(target, payment.id) },
        redirect: "if_required",
      });
      // An error can also mean "already paid": the try before this one went through after all.
      if (!error || error.payment_intent?.status === "succeeded" || error.payment_intent?.status === "processing") {
        router.replace(donePath(target, payment.id));
        return; // stay busy until the confirmation page replaces this one
      }
      // A failed or cancelled 3-D Secure check isn't a card_error, but Stripe says the payment needs a new card.
      const declined = error.type === "card_error" || error.code === "payment_intent_authentication_failure" || error.payment_intent?.status === "requires_payment_method";
      if (declined && error.type !== "validation_error") {
        const reason = error.message ?? "Your card was declined.";
        setNotice({ tone: "danger", title: "Your payment didn't go through.", body: `${reason} Nothing was charged. Try another card or contact your bank.` });
      } else if (error.type !== "validation_error") {
        // validation_error: Stripe already marks the incomplete fields.
        setNotice(unknown);
      }
    } catch {
      setNotice(unknown);
    }
    submitting.current = false;
    setBusy(false);
  }

  const actionProps = {
    type: "submit" as const,
    variant: "strong" as const, // money: "strong" replaces "primary" on this step
    loading: busy,
    loadingLabel: "Paying…",
    disabled: !ready || formFailed || remaining <= 0,
  };
  // After an unknown result, checking comes first; trying again moves into the notice.
  const checkStatus = notice?.check ? <ButtonLink href={donePath(target, payment.id)} variant="strong">Check payment status</ButtonLink> : null;
  const mayBeCharged = busy || Boolean(notice?.check);
  const back = busy ? undefined : review;

  return (
    <TransactionShell
      steps={STEPS[target.type]}
      current={lastStep(target.type)}
      summary={<TransactionSummary title={trip.title} meta={trip.meta} lines={[{ label: trip.line, value: amount }]} total={amount} />}
      summaryLine={`${trip.title} · ${trip.meta}`}
      mobileTotal={checkStatus ? undefined : amount}
      // The total sits beside this button, so the label stays short enough for a 320px screen.
      mobileAction={checkStatus ?? <Button {...actionProps} form={FORM_ID}>Pay now</Button>}
      status={<HoldTimer remaining={remaining} what={what} />}
      backHref={back}
      guardExit
      exitMessage={
        mayBeCharged
          ? "Your payment may still go through. Check your bookings before paying again."
          : `Leaving doesn't release your ${what}. They stay held until ${until}. You aren't charged unless you press Pay.`
      }
    >
      <StepLayout
        id={FORM_ID}
        title={target.type === "flight-change" ? "Pay the fare difference" : "Pay for your booking"}
        guidance="Your card details go straight to Stripe, our payment provider. Doomigo never sees them."
        backHref={back}
        primaryAction={checkStatus ?? <Button {...actionProps}>Pay {amount}</Button>}
        onSubmit={onSubmit}
      >
        {notice ? (
          <Alert tone={notice.tone} title={notice.title} action={notice.check ? <Button {...actionProps} variant="secondary">Try again</Button> : undefined}>
            {notice.body}
          </Alert>
        ) : null}
        {formFailed ? (
          <Alert tone="danger" title="The card form didn't load." action={<Button onClick={onReload}>Try again</Button>}>
            Nothing has been charged.
          </Alert>
        ) : null}
        <div className={styles.card}>
          <PaymentElement onReady={() => setReady(true)} onLoadError={() => setFormFailed(true)} />
        </div>
        <p className={styles.note}>
          You&apos;ll pay <strong className="dg-tnum">{amount}</strong>. Your {what} are held until <strong className="dg-tnum">{until}</strong> your time.
        </p>
      </StepLayout>
    </TransactionShell>
  );
}

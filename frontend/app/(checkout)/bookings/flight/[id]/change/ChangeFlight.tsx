"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { EmptyState } from "@/src/components/brand";
import { ErrorState, LoadingState, StepLayout } from "@/src/components/layouts";
import { TransactionShell, TransactionSummary } from "@/src/components/shells";
import { Alert, Button, ButtonLink, Card, Checkbox, RadioGroup, RouteName, routeText, TextField, useAirports } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatLocalTime, formatMoney, formatTime } from "@/src/lib/format";
import {
  CABIN_LABEL, DIRECTION_LABEL, differenceLabel, hasDeparted, localDate, passengerCounts, payPath, plural,
  type Booking, type ChangeResult, type Direction, type FoundFlight, type Quote, type SearchResult, type Segment,
} from "./change";
import styles from "./Change.module.css";

const STEPS = ["Choose flight", "Review change", "Payment"];
const FORM_ID = "change-form";
const toError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong."));
/** The viewer's date, not UTC's: in the evening west of UTC, UTC is already tomorrow. */
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
/** Search asks for the most the API allows (SCHEMA §10.4); more is shown as a count. */
const SEARCH_LIMIT = 100;

/** T-05 · Change flight (FLT-27, FLT-28). `bookingId` is null for a malformed URL. */
export function ChangeFlight({ bookingId }: { bookingId: string | null }) {
  if (!bookingId) return <Screen icon="search" title="We can't find that booking" description="Check the link, or look for it in your bookings." href="/bookings" action="My bookings" />;
  return <Loaded key={bookingId} bookingId={bookingId} />;
}

function Screen({ icon, title, description, href, action }: { icon: "search" | "error" | "close" | "success"; title: string; description: string; href: string; action: string }) {
  return (
    <TransactionShell steps={STEPS} current={0}>
      <EmptyState compact icon={icon} headingLevel={1} title={title} description={description} actions={<ButtonLink href={href} variant="primary">{action}</ButtonLink>} />
    </TransactionShell>
  );
}

function Loaded({ bookingId }: { bookingId: string }) {
  const router = useRouter();
  const [booking, setBooking] = useState<Booking | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    api<Booking>(`/flight-bookings/${bookingId}`)
      .then((b) => { if (live) { setBooking(b); setError(null); } })
      .catch((err: unknown) => {
        if (!live) return;
        const failure = toError(err);
        if (failure.code === "UNAUTHENTICATED") return router.replace(`/sign-in?next=${encodeURIComponent(`/bookings/flight/${bookingId}/change`)}`);
        if (failure.code !== "SESSION_EXPIRED") setError(failure);
      });
    return () => { live = false; };
  }, [bookingId, version, router]);

  const viewHref = `/bookings/flight/${bookingId}`;
  if (error?.status === 404) return <Screen icon="search" title="We can't find that booking" description="Check the link, or look for it in your bookings." href="/bookings" action="My bookings" />;
  if (!booking) {
    return (
      <TransactionShell steps={STEPS} current={0}>
        {error ? <ErrorState title="We couldn't load your booking" onRetry={() => { setError(null); setVersion((v) => v + 1); }} /> : <LoadingState label="Loading your booking" />}
      </TransactionShell>
    );
  }
  if (booking.status !== "CONFIRMED") {
    return <Screen icon="close" title="This booking can't be changed" description="Only a confirmed booking can move to another flight. Open the booking to see where it stands." href={viewHref} action="View booking" />;
  }
  if (booking.segments.every((s) => hasDeparted(s))) {
    return <Screen icon="close" title="This flight has already left" description="A flight that has departed can't be changed." href={viewHref} action="View booking" />;
  }
  return <ChangeForm booking={booking} viewHref={viewHref} />;
}

function ChangeForm({ booking, viewHref }: { booking: Booking; viewHref: string }) {
  const router = useRouter();
  const airports = useAirports();
  // Fixed at mount: a leg leaving while the page is open must not empty this under the state below.
  // The API refuses a departed leg (FLIGHT_DEPARTED), and describe() explains it.
  const [upcoming] = useState(() => booking.segments.filter((s) => !hasDeparted(s)));
  const [direction, setDirection] = useState<Direction>(upcoming[0].direction);
  const segment: Segment = upcoming.find((s) => s.direction === direction) ?? upcoming[0];
  const [date, setDate] = useState(localDate(segment.flight.departure.local));
  const [found, setFound] = useState<{ flights: FoundFlight[]; total: number } | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<ApiError | null>(null);

  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [acceptError, setAcceptError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "danger" | "warning"; title: string; body?: string } | null>(null);
  const [applied, setApplied] = useState<ChangeResult["change"] | null>(null);

  const cabinClass = segment.cabin.cabinClass;
  const currency = booking.price.currency;

  async function search() {
    setSearching(true);
    setSearchError(null);
    try {
      const result = await api<SearchResult>("/flights/search", {
        query: {
          originAirportId: segment.flight.originAirportId,
          destinationAirportId: segment.flight.destinationAirportId,
          departureDate: date,
          cabinClass,
          ...passengerCounts(booking.passengers),
          limit: SEARCH_LIMIT,
        },
      });
      // shortcut: one page of SEARCH_LIMIT, the rest only counted; add paging if a route ever runs past it in a day.
      setFound({ flights: result.items.filter((f) => f.id !== segment.flight.id), total: result.total });
    } catch (err) {
      setSearchError(toError(err));
    } finally {
      setSearching(false);
    }
  }

  useEffect(() => {
    if (notice) document.getElementById("change-notice")?.focus();
  }, [notice]);

  // Select and "Choose a different flight" swap the whole step: start reading it from the top.
  const reviewing = quote !== null;
  const swapped = useRef(false);
  useEffect(() => {
    if (swapped.current) document.getElementById("main")?.focus();
    swapped.current = true;
  }, [reviewing]);

  function onSearch(e: FormEvent) {
    e.preventDefault();
    void search();
  }

  async function choose(flightId: string) {
    setQuoting(flightId);
    setNotice(null);
    try {
      setQuote(await api<Quote>(`/flight-bookings/${booking.id}/change-flight`, { query: { direction, flightId } }));
      setAccepted(false);
      setAcceptError(false);
    } catch (err) {
      setNotice(describe(toError(err)));
    } finally {
      setQuoting(null);
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (!quote || busy) return;
    if (quote.airlineChanged && !accepted) {
      setAcceptError(true);
      document.getElementById("accept-policies")?.focus();
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const result = await api<ChangeResult>(`/flight-bookings/${booking.id}/change-flight`, {
        method: "PATCH",
        body: {
          direction: quote.direction,
          flightId: quote.to.flight.id,
          expectedDifferenceMinor: quote.differenceMinor,
          ...(quote.airlineChanged ? { acceptPolicies: true } : {}),
        },
      });
      if (result.change.status === "PENDING_PAYMENT") return router.push(payPath(booking.id));
      setApplied(result.change);
    } catch (err) {
      const failure = toError(err);
      // The price moved: nothing changed. Show the new quote for them to accept or walk away.
      const fresh = failure.code === "PRICE_CHANGED" ? (failure.details as { quote?: Quote } | undefined)?.quote : undefined;
      if (fresh) setQuote(fresh);
      setNotice(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  if (applied) {
    const refund = applied.refundMinor > 0;
    return (
      <TransactionShell steps={STEPS} current={2}>
        <EmptyState
          compact icon="success" headingLevel={1} title="Your flight is changed"
          description={refund ? `${formatMoney(applied.refundMinor, currency)} goes back to your card. Your reference and tickets stay the same.` : "Nothing more to pay. Your reference and tickets stay the same."}
          actions={<ButtonLink href={viewHref} variant="primary">View booking</ButtonLink>}
        />
      </TransactionShell>
    );
  }

  const route = routeText(airports, segment.flight.originAirportId, segment.flight.destinationAirportId);

  if (quote) {
    const { from, to } = quote;
    const diff = quote.differenceMinor;
    // The headline is what is paid or refunded now; the new trip total is only context.
    const total = formatMoney(Math.abs(diff), quote.currency);
    const action = <Button type="submit" form={FORM_ID} variant="strong" loading={busy} loadingLabel="Changing…">{diff > 0 ? `Continue to pay ${total}` : "Confirm change"}</Button>;
    return (
      <TransactionShell
        steps={STEPS} current={1}
        backHref={undefined}
        summaryLine={`${route} · ${DIRECTION_LABEL[quote.direction]}`}
        mobileTotal={total} mobileAction={action}
        summary={
          <TransactionSummary
            overline="Your change" title={route} meta={`Booking ${booking.bookingReference ?? ""}`.trim()}
            lines={[
              { label: "Current flight", value: formatMoney(quote.oldLegMinor, quote.currency) },
              { label: "New flight", value: formatMoney(quote.newLegMinor, quote.currency) },
              { label: "New trip total", value: formatMoney(quote.newTotalMinor, quote.currency) },
            ]}
            total={total} totalLabel={differenceLabel(diff)}
          />
        }
      >
        <StepLayout
          id={FORM_ID} onSubmit={confirm}
          title="Review your change"
          guidance="Your booking stays confirmed with the same reference. Check the new flight and the price difference."
          primaryAction={action}
        >
          {notice ? (
            <div id="change-notice" tabIndex={-1} className={styles.focusable}>
              <Alert tone={notice.tone} title={notice.title}>{notice.body}</Alert>
            </div>
          ) : null}
          <Card className={styles.block}>
            <div className={styles.compare}>
              <div><h2>Current flight</h2><FlightLine segment={from} /></div>
              <div><h2>New flight</h2><FlightLine segment={to} /></div>
            </div>
            <p className={styles.total}><span>{differenceLabel(diff)}</span><strong>{total}</strong></p>
            <p className={styles.note}>
              {diff > 0 ? "You pay the difference next. The new seats are held for 10 minutes, and your booking stays as it is until you pay." : diff < 0 ? "The difference is refunded to the card you paid with." : "The fares match, so nothing is charged or refunded."}
            </p>
          </Card>
          {quote.airlineChanged && quote.policies ? (
            <Card className={styles.block}>
              <h2>{quote.policies.airlineName} policies</h2>
              <p className={styles.note}>This flight is with a different airline, so its policies apply to your booking after the change.</p>
              <ul className={styles.list}>
                {quote.policies.cancellation.refundable && quote.policies.cancellation.tiers.length
                  ? quote.policies.cancellation.tiers.map((t) => (
                      <li key={t.daysBeforeDeparture}>{`Cancel ${t.daysBeforeDeparture}+ days before departure: ${t.refundPercent}% refund${t.flatFeeMinor ? `, minus a ${formatMoney(t.flatFeeMinor, quote.currency)} fee` : ""}`}</li>
                    ))
                  : <li>Non-refundable.</li>}
                <li>
                  {quote.policies.baggage.extraBagPriceMinor === null ? "Extra bags aren't sold" : `Extra bags ${formatMoney(quote.policies.baggage.extraBagPriceMinor, quote.currency)} each`}
                  {`, up to ${plural(quote.policies.baggage.maxExtraBagsPerPassenger, "bag")} per passenger.`}
                </li>
              </ul>
              <Checkbox
                id="accept-policies" checked={accepted} aria-invalid={acceptError || undefined} aria-describedby={acceptError ? "accept-error" : undefined}
                onChange={(e) => { setAccepted(e.target.checked); setAcceptError(false); }}
                label={`I accept ${quote.policies.airlineName}'s cancellation and baggage policies`}
              />
              {acceptError ? <p id="accept-error" className={styles.error}>Tick the box to accept the policies before changing.</p> : null}
            </Card>
          ) : null}
          <Button type="button" variant="ghost" onClick={() => { setQuote(null); setNotice(null); }}>Choose a different flight</Button>
        </StepLayout>
      </TransactionShell>
    );
  }

  return (
    <TransactionShell steps={STEPS} current={0} backHref={viewHref}>
      <StepLayout
        id={FORM_ID} onSubmit={onSearch}
        title="Move to another flight"
        guidance={`Pick a flight on the same route (${route}) in ${CABIN_LABEL[cabinClass] ?? cabinClass}. Any date or airline works.`}
        backHref={viewHref}
        primaryAction={<Button type="submit" variant="primary" loading={searching} loadingLabel="Searching…">Search flights</Button>}
      >
        {notice ? (
          <div id="change-notice" tabIndex={-1} className={styles.focusable}>
            <Alert tone={notice.tone} title={notice.title}>{notice.body}</Alert>
          </div>
        ) : null}
        {booking.pendingChange ? (
          <Alert tone="warning" title="A change is waiting for payment" action={<ButtonLink href={payPath(booking.id)} variant="secondary">Pay {formatMoney(booking.pendingChange.amountDueMinor, booking.pendingChange.currency)}</ButtonLink>}>
            {`Your move to ${booking.pendingChange.flight.flight.flightNumber} on ${formatDate(booking.pendingChange.flight.flight.departure.local)} at ${formatLocalTime(booking.pendingChange.flight.flight.departure.local)} is held`}
            {booking.pendingChange.holdExpiresAt ? ` until ${formatTime(booking.pendingChange.holdExpiresAt, Intl.DateTimeFormat().resolvedOptions().timeZone)}` : ""}
            . Pay to finish it, or choose another flight here to replace it.
          </Alert>
        ) : null}
        {upcoming.length > 1 ? (
          <RadioGroup
            legend="Which flight do you want to change?" value={direction}
            onChange={(d) => { const next = upcoming.find((s) => s.direction === d); setDirection(d); if (next) setDate(localDate(next.flight.departure.local)); setFound(null); }}
            options={upcoming.map((s) => ({ value: s.direction, label: DIRECTION_LABEL[s.direction], description: `${routeText(airports, s.flight.originAirportId, s.flight.destinationAirportId)} · ${formatDate(s.flight.departure.local)} at ${formatLocalTime(s.flight.departure.local)}` }))}
          />
        ) : (
          <Card className={styles.block}><h2>Your current flight</h2><FlightLine segment={segment} /></Card>
        )}
        <TextField label="New departure date" type="date" min={today()} value={date} required onChange={(e) => { setDate(e.target.value); setFound(null); }} />
        {searchError ? <Alert tone="danger" title="We couldn't search flights" action={<Button variant="secondary" onClick={() => void search()}>Try again</Button>}>{searchError.message}</Alert> : null}
        {/* Always rendered, so the count is announced when results arrive. A date-only string is read as UTC. */}
        <p role="status" className={found?.flights.length ? styles.note : "dg-sr-only"}>
          {!found ? "" : found.flights.length === 0 ? "No other flights that day."
            : found.total > SEARCH_LIMIT ? `Showing the first ${SEARCH_LIMIT} of ${found.total} flights on ${formatDate(date, "UTC")}.`
            : `${plural(found.flights.length, "flight")} on ${formatDate(date, "UTC")}.`}
        </p>
        {found ? (
          found.flights.length === 0 ? (
            <EmptyState compact icon="search" title="No other flights that day" description="Try another date. Only flights with enough seats in your cabin are listed." />
          ) : (
            <ul className={styles.flights} aria-label="Available flights">
              {found.flights.map((f) => {
                const cabin = f.cabins.find((c) => c.cabinClass === cabinClass);
                return (
                  <li key={f.id}>
                    <Card className={styles.flight} padding="compact">
                      <div className={styles.flightInfo}>
                        <strong>{formatLocalTime(f.departureLocal)} → {formatLocalTime(f.arrivalLocal)}</strong>
                        <span>{f.airline.name} · {f.flightNumber} · {formatDate(f.departureLocal)}</span>
                        {cabin ? <span>{plural(cabin.seatsAvailable, "seat")} left in {CABIN_LABEL[cabin.cabinClass] ?? cabin.cabinClass}</span> : null}
                      </div>
                      <div className={styles.flightSide}>
                        {cabin ? <span className={styles.price}>{formatMoney(cabin.priceMinor, cabin.currency)}</span> : null}
                        <Button type="button" variant="secondary" loading={quoting === f.id} loadingLabel="Pricing…" disabled={quoting !== null} onClick={() => void choose(f.id)}>Select</Button>
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )
        ) : null}
        <p className={styles.note}>Prices shown are per adult. You&apos;ll see the exact difference for your passengers before you confirm. <Link href={viewHref}>Keep my current flight</Link></p>
      </StepLayout>
    </TransactionShell>
  );
}

function FlightLine({ segment }: { segment: Segment }) {
  const { flight } = segment;
  return (
    <p>
      <strong><RouteName from={flight.originAirportId} to={flight.destinationAirportId} /></strong>
      <span>{formatDate(flight.departure.local)} · {formatLocalTime(flight.departure.local)} → {formatLocalTime(flight.arrival.local)}</span>
      <span>{flight.airline.name} · {flight.flightNumber} · {CABIN_LABEL[segment.cabin.cabinClass] ?? segment.cabin.cabinClass}</span>
    </p>
  );
}

/** What each refusal means for the traveler. Nothing is changed in any of these cases. */
function describe(err: ApiError): { tone: "danger" | "warning"; title: string; body?: string } {
  switch (err.code) {
    case "PRICE_CHANGED": return { tone: "warning", title: "The price changed", body: "Nothing was changed. Check the new difference below and confirm again." };
    case "INSUFFICIENT_INVENTORY": return { tone: "danger", title: "Not enough seats left", body: "That flight no longer has seats for everyone. Choose another one." };
    case "FLIGHT_NOT_BOOKABLE": return { tone: "danger", title: "That flight can't be booked", body: "It has left or isn't on sale any more. Choose another one." };
    case "FLIGHT_DEPARTED": return { tone: "danger", title: "Your flight has already left", body: "A flight that has departed can't be changed." };
    case "FLIGHT_CANCELLED_BY_AIRLINE": return { tone: "danger", title: "The airline cancelled this flight", body: "It's refunded in full automatically, so there's nothing to change." };
    case "POLICIES_NOT_ACCEPTED": return { tone: "danger", title: "Accept the airline's policies", body: "Tick the box for the new airline's policies, then confirm." };
    case "CONFLICT": return { tone: "warning", title: "That flight was busy", body: "Nothing was changed. Try again." };
    case "INVALID_STATE_TRANSITION": return { tone: "danger", title: "This booking changed", body: "It was cancelled or changed somewhere else. Reload the page to see where it stands." };
    case "HOLD_EXPIRED": return { tone: "warning", title: "The hold on the new seats ended", body: "Nothing was changed. Choose the flight again to get a fresh price." };
    case "EMAIL_NOT_VERIFIED": return { tone: "danger", title: "Verify your email first", body: "Changing a booking needs a verified email address." };
    default: return { tone: "danger", title: "We couldn't do that", body: err.message };
  }
}

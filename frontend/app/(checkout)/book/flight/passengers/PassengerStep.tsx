"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { EmptyState } from "@/src/components/brand";
import { ErrorState, LoadingState, StepGroup, StepLayout } from "@/src/components/layouts";
import { TransactionShell, TransactionSummary } from "@/src/components/shells";
import { Alert, Button, ButtonLink, ConfirmDialog, Icon, NumberStepper, RouteName, TextField } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatDuration, formatLocalTime, formatMoney } from "@/src/lib/format";
import {
  birthDateRange, CABIN_LABEL, countsLabel, DIRECTION_LABEL, draftKey, estimatePrice, fieldId, MAX_NAME_LENGTH, passengerTypes, priceKey,
  priceLineLabel, readDraft, requestBody, selectionQuery, serverErrors, TYPE_HINT, TYPE_LABEL, validate, writeDraft,
  type BaggagePolicy, type Direction, type Flight, type Leg, type PassengerForm, type PassengerType, type Price, type Selection,
} from "./booking";
import styles from "./PassengerStep.module.css";

const STEPS = ["Passengers", "Seats", "Review", "Payment"];
const FORM_ID = "passengers-form";
const NOTICE_ID = "step-notice";
/** The button says what it does: it starts the seat hold (FLT-22). */
const ACTION_LABEL = "Hold seats and continue";
const HOLD_MINUTES = 10; // backend FLIGHT_HOLD_MINUTES
const PRICE_DELAY_MS = 500;

type Blocked = { title: string; description: string };
const UNAVAILABLE: Blocked = { title: "This flight isn't available", description: "It may have been withdrawn. Search again to choose another flight." };

type Loaded = { legs: Leg[] } | { blocked: Blocked } | { failed: ApiError };
type Notice = { tone: "danger" | "warning" | "info"; title: string; body?: string; link?: { href: string; label: string } };

/** The viewer's own date as YYYY-MM-DD. */
const localToday = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

/** A 404 (flight gone, airline deactivated) means it can't be booked, which a retry won't fix; anything else is a failed load. */
function notFound(err: unknown): null {
  if (err instanceof ApiError && err.status === 404) return null;
  throw err;
}

/** Both flights and their airlines' bag limits, or why they can't be booked. Each set of requests runs in parallel. */
async function loadLegs({ segments, counts }: Selection): Promise<Loaded> {
  const flights = await Promise.all(segments.map((s) => api<Flight>(`/flights/${s.flightId}`).catch(notFound)));
  const legs: Omit<Leg, "maxBags" | "bagPriceMinor">[] = [];
  for (const [i, segment] of segments.entries()) {
    const flight = flights[i];
    if (!flight) return { blocked: UNAVAILABLE };
    const cabin = flight.cabins.find((c) => c.id === segment.cabinId);
    if (!cabin) return { blocked: UNAVAILABLE };
    const name = flight.flightNumber; // already starts with the airline code, e.g. MS799
    if (flight.status !== "SCHEDULED" || new Date(flight.departureUtc).getTime() <= Date.now()) {
      return { blocked: { title: `Flight ${name} can't be booked`, description: "It has been cancelled or has already departed. Search again to choose another flight." } };
    }
    const seats = counts.adults + counts.children; // infants travel on a lap
    if (cabin.seatsAvailable < seats) {
      return { blocked: { title: "Not enough seats left", description: `Flight ${name} has ${cabin.seatsAvailable} left in this cabin and you need ${seats}. Choose another flight or cabin.` } };
    }
    legs.push({ direction: segment.direction, flight, cabin });
  }
  // An empty body (undefined) means the airline sells no extra bags; null means the airline is gone.
  const policies = await Promise.all(
    legs.map(({ flight }) => api<BaggagePolicy | undefined>(`/airlines/${flight.airline.id}/baggage-policy`).catch(notFound)),
  );
  if (policies.includes(null)) return { blocked: UNAVAILABLE };
  return {
    legs: legs.map((leg, i) => ({
      ...leg,
      maxBags: policies[i]?.maxExtraBagsPerPassenger ?? 0,
      bagPriceMinor: policies[i]?.extraBagPriceMinor ?? null,
    })),
  };
}

function Shell({ children, ...rest }: { children: ReactNode } & Partial<Parameters<typeof TransactionShell>[0]>) {
  return (
    <TransactionShell steps={STEPS} current={0} {...rest}>
      {children}
    </TransactionShell>
  );
}

function BlockedState({ title, description }: Blocked) {
  return (
    <Shell>
      <EmptyState compact icon="plane" headingLevel={1} title={title} description={description} actions={<ButtonLink href="/flights" variant="primary">Search flights</ButtonLink>} />
    </Shell>
  );
}

/** T-01 · Passengers and bags (FLT-19, FLT-12, FLT-08, FLT-21, FLT-22). */
export function PassengerStep({ selection, userId }: { selection: Selection | null; userId: string }) {
  if (!selection) {
    return <BlockedState title="This booking link is incomplete" description="Search for a flight and choose a cabin to start booking." />;
  }
  return <LoadedStep key={selectionQuery(selection)} selection={selection} userId={userId} />;
}

function LoadedStep({ selection, userId }: { selection: Selection; userId: string }) {
  const [loaded, setLoaded] = useState<(Loaded & { passengers?: PassengerForm[] }) | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = draftKey(userId, selection);
  // The server component hands over a new object on each render; the query string is its identity.
  const query = selectionQuery(selection);
  const selectionRef = useRef(selection);
  useEffect(() => {
    selectionRef.current = selection;
  });

  useEffect(() => {
    let live = true;
    const chosen = selectionRef.current;
    loadLegs(chosen)
      .then((result) => {
        if (!live) return;
        // The draft is read here, in the browser, so the server and first client render agree.
        setLoaded("legs" in result ? { ...result, passengers: readDraft(() => sessionStorage, key, passengerTypes(chosen.counts), result.legs) } : result);
      })
      .catch((err: unknown) => {
        if (live) setLoaded({ failed: err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.") });
      });
    return () => {
      live = false;
    };
  }, [query, key, attempt]);

  if (!loaded) {
    return (
      <Shell>
        <LoadingState label="Loading your flight" />
      </Shell>
    );
  }
  if ("failed" in loaded) {
    return (
      <Shell>
        <ErrorState
          title="We couldn't load your flight"
          description={loaded.failed.code === "NETWORK_ERROR" ? loaded.failed.message : "Please try again in a moment. No seats have been held."}
          onRetry={() => {
            setLoaded(null);
            setAttempt((n) => n + 1);
          }}
        />
      </Shell>
    );
  }
  if ("blocked" in loaded) return <BlockedState {...loaded.blocked} />;
  return <PassengerFormStep selection={selection} legs={loaded.legs} initial={loaded.passengers!} storageKey={key} />;
}

function PassengerFormStep({ selection, legs, initial, storageKey }: { selection: Selection; legs: Leg[]; initial: PassengerForm[]; storageKey: string }) {
  const router = useRouter();
  const types = useMemo(() => passengerTypes(selection.counts), [selection.counts]);
  const departureDate = legs[0].flight.departureLocalDate;
  const roundTrip = legs.length === 2;
  const [today] = useState(localToday);

  const [passengers, setPassengers] = useState(initial);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [fromServer, setFromServer] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState<string[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState<"checking" | "holding" | null>(null);
  const [quote, setQuote] = useState<{ key: string; price: Price } | null>(null);
  const [priceFailed, setPriceFailed] = useState<string | null>(null);
  const submitting = useRef(false);
  /** A hold failed without an answer (connection lost, server fault): it may exist, so the next try asks first. */
  const holdUncertain = useRef(false);
  const [askRetry, setAskRetry] = useState(false);

  const found = validate(passengers, { types, legs, departureDate, today });
  const complete = Object.keys(found).length === 0;
  const body = requestBody(selection, passengers);
  const currentKey = priceKey(body);
  // A price is only shown while it still matches what's on the form.
  const price = complete && quote?.key === currentKey ? quote.price : null;
  const shownError = (id: string) => (touched.has(id) ? found[id] : undefined) ?? fromServer[id];

  const bodyRef = useRef(body);
  useEffect(() => {
    bodyRef.current = body;
  });

  const needsPrice = complete && quote?.key !== currentKey;
  useEffect(() => {
    if (!needsPrice) return;
    let live = true;
    const timer = window.setTimeout(() => {
      api<{ price: Price }>("/flight-bookings/summary", { body: bodyRef.current })
        .then((summary) => {
          if (!live) return;
          setQuote({ key: currentKey, price: summary.price });
          setPriceFailed(null);
        })
        .catch(() => live && setPriceFailed(currentKey)); // Continue shows what's wrong
    }, PRICE_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [needsPrice, currentKey]);

  // A notice only appears after the action was pressed: move focus (and the view) to it.
  useEffect(() => {
    if (notice) document.getElementById(NOTICE_ID)?.focus();
  }, [notice]);

  const touch = useCallback((id: string) => setTouched((t) => (t.has(id) ? t : new Set(t).add(id))), []);

  function update(index: number, change: (p: PassengerForm) => PassengerForm, id: string) {
    const next = passengers.map((p, i) => (i === index ? change(p) : p));
    setPassengers(next);
    writeDraft(() => sessionStorage, storageKey, next);
    setNotice(null);
    // What the server said about a field no longer applies once it's edited.
    setFromServer((errors) => {
      if (!(id in errors)) return errors;
      const rest = { ...errors };
      delete rest[id];
      return rest;
    });
  }

  function focusSummary() {
    requestAnimationFrame(() => document.getElementById("step-errors")?.focus());
  }

  function showFailure(err: ApiError, stage: "checking" | "holding") {
    const fields = serverErrors(err.details);
    if (err.status === 400 && Object.keys(fields).length) {
      setFromServer(fields);
      setSubmitted(Object.keys(fields));
      return focusSummary();
    }
    const searchAgain = { href: "/flights", label: "Search flights" };
    const show = (n: Notice) => setNotice(n);
    switch (err.code) {
      case "UNAUTHENTICATED":
        return router.replace(`/sign-in?next=${encodeURIComponent(`/book/flight/passengers?${selectionQuery(selection)}`)}`);
      case "SESSION_EXPIRED":
        return; // api() is already sending the traveler to sign in
      case "EMAIL_NOT_VERIFIED":
        return show({ tone: "warning", title: "Verify your email to book.", body: "No seats have been held. Your details are saved in this tab.", link: { href: "/verify-email", label: "Verify email" } });
      case "FORBIDDEN":
        return show({ tone: "danger", title: "Only traveler accounts can book flights." });
      case "INSUFFICIENT_INVENTORY":
        return show({ tone: "danger", title: "There aren't enough seats left.", body: "No seats have been held. Choose another flight or cabin.", link: searchAgain });
      case "FLIGHT_NOT_BOOKABLE":
      case "NOT_FOUND":
        return show({ tone: "danger", title: "This flight can no longer be booked.", body: "No seats have been held.", link: searchAgain });
      case "CONFLICT":
        return show({ tone: "warning", title: "This flight is busy right now.", body: `No seats have been held. Press ${ACTION_LABEL} to try again.` });
      case "VALIDATION_FAILED":
        return show({ tone: "danger", title: "These flights and passengers can't be booked together.", body: "No seats have been held. Search again to choose your flights.", link: searchAgain });
    }
    // A lost connection or server fault during the hold leaves its outcome unknown.
    if (stage === "holding") holdUncertain.current = true;
    show(
      stage === "holding"
        ? { tone: "danger", title: "We couldn't confirm whether your seats were held.", body: `Check your connection, then press ${ACTION_LABEL}. We'll ask before trying again, so you don't hold seats twice. Seats held without payment are released after ${HOLD_MINUTES} minutes.` }
        : { tone: "danger", title: "We couldn't check your booking.", body: `No seats have been held. Check your connection and press ${ACTION_LABEL} to try again.` },
    );
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  async function submit(retryConfirmed = false) {
    if (submitting.current) return;
    setNotice(null);
    setFromServer({});
    setTouched((t) => new Set([...t, ...Object.keys(found)]));
    setSubmitted(Object.keys(found));
    if (!complete) return focusSummary();
    // shortcut: the API takes no idempotency key and never lists Pending Payment holds, so the page
    // can't check whether a lost hold exists; it asks instead. Check for the hold once the backend allows it.
    if (holdUncertain.current && !retryConfirmed) return setAskRetry(true);

    submitting.current = true;
    let stage: "checking" | "holding" = "checking";
    let leaving = false;
    setBusy(stage);
    try {
      const request = requestBody(selection, passengers);
      const { price: latest } = await api<{ price: Price }>("/flight-bookings/summary", { body: request });
      // Seats are never held at a price the traveler hasn't seen.
      const seen = price !== null && price.totalMinor === latest.totalMinor && price.currency === latest.currency;
      if (!seen) {
        setQuote({ key: priceKey(request), price: latest });
        setNotice({
          tone: "info",
          title: price ? `The total is now ${formatMoney(latest.totalMinor, latest.currency)}.` : `Your total is ${formatMoney(latest.totalMinor, latest.currency)}.`,
          body: `Press ${ACTION_LABEL} again to hold your seats at this price. Nothing is held yet.`,
        });
      } else {
        stage = "holding";
        setBusy(stage);
        const booking = await api<{ id: string }>("/flight-bookings", { body: request });
        writeDraft(() => sessionStorage, storageKey, null);
        // Replace, so Back can't return to this form and hold the seats twice.
        router.replace(`/book/flight/${booking.id}/seats`);
        leaving = true; // stay busy until the next step replaces this page
      }
    } catch (err) {
      // Anything unexpected (an odd response body, a bug) is treated like a lost connection.
      showFailure(err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong."), stage);
    } finally {
      if (!leaving) {
        submitting.current = false;
        setBusy(null);
      }
    }
  }

  const summaryErrors = submitted
    .map((id) => ({ id, message: found[id] ?? fromServer[id] }))
    .filter((e) => e.message)
    .map((e) => ({ fieldId: e.id, message: `Passenger ${Number(/^p(\d+)-/.exec(e.id)?.[1] ?? 0) + 1}: ${e.message}` }));

  const [first] = legs;
  // Back to the flight with the whole selection (cabin, return flight, passenger counts), on every width.
  const backHref = `/flights/${first.flight.id}?${selectionQuery(selection)}`;
  const route = `${first.flight.originAirport.city.name} ${roundTrip ? "⇄" : "→"} ${first.flight.destinationAirport.city.name}`;
  // Honest money: the fares already loaded give a price from the start; the server's quote replaces it.
  const shownPrice = price ?? estimatePrice(legs, selection.counts, passengers);
  const money = shownPrice ? formatMoney(shownPrice.totalMinor, shownPrice.currency) : null;
  const total = money && !price ? `About ${money}` : money;
  const pending = !complete
    ? "An estimate from the fares. We confirm the price before holding your seats."
    : priceFailed === currentKey
      ? `We couldn't confirm the price. Press ${ACTION_LABEL} to try again.`
      : "Confirming the price…";

  const actionProps = {
    type: "submit" as const,
    variant: "primary" as const,
    loading: busy !== null,
    loadingLabel: busy === "holding" ? "Holding seats…" : "Checking…",
  };

  const summary = (
    <TransactionSummary
      title={route}
      meta={
        <ul className={styles.flights}>
          {legs.map(({ direction, flight, cabin }) => (
            <li key={direction}>
              <strong>
                {roundTrip ? `${DIRECTION_LABEL[direction]}: ` : ""}
                <RouteName from={flight.originAirport.code} to={flight.destinationAirport.code} />
              </strong>
              <span>
                <span className="dg-mono">{flight.flightNumber}</span> · {flight.airline.name}
              </span>
              <span className="dg-tnum">
                {formatDate(flight.departureLocal)} · {formatLocalTime(flight.departureLocal)} to {formatLocalTime(flight.arrivalLocal)}
                {flight.arrivalLocal.slice(0, 10) !== flight.departureLocal.slice(0, 10) ? ` on ${formatDate(flight.arrivalLocal)}` : ""}
              </span>
              <span>Local times · {formatDuration(flight.durationMinutes)} · {CABIN_LABEL[cabin.cabinClass] ?? "Cabin"}</span>
            </li>
          ))}
        </ul>
      }
      lines={[
        ...(shownPrice?.lines.map((line) => ({ label: priceLineLabel(line, roundTrip), value: formatMoney(line.totalMinor, shownPrice.currency) })) ?? []),
        ...(price ? [] : [{ label: <span className={styles.waiting}>{pending}</span>, value: "" }]),
      ]}
      total={total ?? "—"}
    />
  );

  return (
    <Shell
      summary={summary}
      summaryLine={`${route} · ${countsLabel(selection.counts)}`}
      mobileTotal={total ?? "—"}
      // The phone bar is narrow: the short form keeps the verb and leaves the total room on one line.
      mobileAction={<Button {...actionProps} form={FORM_ID}>Hold seats</Button>}
      backHref={backHref}
    >
      <StepLayout
        id={FORM_ID}
        title="Who's travelling?"
        guidance={`Enter each name and date of birth as they appear on the passport or ID. Holding your seats keeps them for ${HOLD_MINUTES} minutes while you choose seats and pay. Nothing is charged until you pay.`}
        errors={summaryErrors}
        backHref={backHref}
        primaryAction={<Button {...actionProps}>{ACTION_LABEL}</Button>}
        onSubmit={onSubmit}
      >
        <BagAllowance legs={legs} />
        {passengers.map((passenger, index) => (
          <PassengerFields
            key={index}
            index={index}
            type={types[index]}
            passenger={passenger}
            legs={legs}
            birthDates={birthDateRange(types[index], departureDate, today)}
            error={shownError}
            onBlur={touch}
            onChange={(change, id) => update(index, change, id)}
          />
        ))}
        {/* Next to the action row, and focused when it appears, so it's seen where Continue was pressed (09: inline, where the problem is). */}
        {notice ? (
          <div id={NOTICE_ID} tabIndex={-1} className={styles.notice}>
            <Alert tone={notice.tone} title={notice.title} action={notice.link ? <Link href={notice.link.href}>{notice.link.label}</Link> : undefined}>
              {notice.body}
            </Alert>
          </div>
        ) : null}
      </StepLayout>
      <ConfirmDialog
        open={askRetry}
        onCancel={() => setAskRetry(false)}
        onConfirm={() => {
          setAskRetry(false);
          void submit(true);
        }}
        title="Try to hold your seats again?"
        body="We couldn't tell whether your last try went through. If it did, this holds a second set of seats. Nothing is charged until you pay, and seats you don't pay for are released after 10 minutes."
        confirmLabel="Hold seats"
      />
    </Shell>
  );
}

type PassengerFieldsProps = {
  index: number;
  type: PassengerType;
  passenger: PassengerForm;
  legs: Leg[];
  /** Dates of birth this ticket type allows on the departure date. */
  birthDates: { min: string; max: string };
  error: (id: string) => string | undefined;
  onBlur: (id: string) => void;
  onChange: (change: (p: PassengerForm) => PassengerForm, id: string) => void;
};

/** What each cabin includes, said once for everyone instead of in every passenger's card. */
function BagAllowance({ legs }: { legs: Leg[] }) {
  return (
    <div className={styles.allowances}>
      {legs.map(({ direction, flight, cabin, maxBags }) => {
        const where = legs.length === 2 ? `${DIRECTION_LABEL[direction]} flight` : "This flight";
        const { freeBagCount: free, maxWeightKgPerBag: limit } = cabin;
        return (
          <p key={direction} className={styles.allowance}>
            <Icon name="luggage" size={16} />
            <span>
              <strong>{where}:</strong> {free ? `${free} free ${free === 1 ? "bag" : "bags"} per passenger, up to ${limit} kg each.` : "No free bags."}
              {maxBags === 0 ? ` ${flight.airline.name} doesn't sell extra bags.` : ""}
            </span>
          </p>
        );
      })}
    </div>
  );
}

function PassengerFields({ index, type, passenger, legs, birthDates, error, onBlur, onChange }: PassengerFieldsProps) {
  const text = (field: "fullName" | "dateOfBirth" | "documentNumber") => {
    const id = fieldId(index, field);
    return {
      id,
      value: passenger[field],
      error: error(id),
      onBlur: () => onBlur(id),
      onChange: (e: { target: { value: string } }) => {
        const value = field === "documentNumber" ? e.target.value.toUpperCase() : e.target.value;
        onChange((p) => ({ ...p, [field]: value }), id);
      },
    };
  };
  const bagsId = fieldId(index, "extraBags");

  const setBags = (direction: Direction, count: number, weight: string, id: string) =>
    onChange((p) => ({ ...p, bags: { ...p.bags, [direction]: { count, weight } } }), id);

  return (
    <StepGroup title={`Passenger ${index + 1} · ${TYPE_LABEL[type]} (${TYPE_HINT[type]})`}>
      <TextField label="Full name" autoComplete="off" maxLength={MAX_NAME_LENGTH} className={styles.wide} {...text("fullName")} />
      <TextField label="Date of birth" type="date" min={birthDates.min} max={birthDates.max} {...text("dateOfBirth")} />
      <TextField label="Passport or ID number" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={20} mono {...text("documentNumber")} />

      {/* A named group, so the error summary's link lands on it and the server's bag error is read with it. */}
      {legs.some((leg) => leg.maxBags > 0) ? (
      <div
        id={bagsId}
        tabIndex={-1}
        role="group"
        aria-labelledby={`${bagsId}-title`}
        aria-describedby={error(bagsId) ? `${bagsId}-error` : undefined}
        className={styles.bags}
      >
        <h2 id={`${bagsId}-title`} className={styles.bagsTitle}>
          Extra bags<span className="dg-sr-only"> for passenger {index + 1}</span>
        </h2>
        {error(bagsId) ? (
          <p id={`${bagsId}-error`} className={styles.bagsError}>
            <Icon name="error" size={16} />
            {error(bagsId)}
          </p>
        ) : null}
        {legs.filter((leg) => leg.maxBags > 0).map((leg) => {
          const bags = passenger.bags[leg.direction] ?? { count: 0, weight: "" };
          const weightId = fieldId(index, `weight-${leg.direction}`);
          const limit = leg.cabin.maxWeightKgPerBag;
          return (
            <div key={leg.direction} className={styles.leg}>
              <NumberStepper
                label={legs.length === 2 ? `${DIRECTION_LABEL[leg.direction]} flight` : "Number of extra bags"}
                help={`Up to ${leg.maxBags}${leg.bagPriceMinor !== null ? `, ${formatMoney(leg.bagPriceMinor, leg.cabin.currency)} each` : ""}`}
                value={bags.count}
                max={leg.maxBags}
                // The weight starts at the cabin's limit and stays editable.
                onChange={(count) => setBags(leg.direction, count, bags.weight || String(limit), bagsId)}
              />
              {bags.count > 0 ? (
                <TextField
                  id={weightId}
                  label="Weight of each extra bag, in kg"
                  help={`Up to ${limit} kg`}
                  type="number"
                  inputMode="decimal"
                  min={0.1}
                  max={limit}
                  step="any"
                  value={bags.weight}
                  error={error(weightId)}
                  onBlur={() => onBlur(weightId)}
                  onChange={(e) => setBags(leg.direction, bags.count, e.target.value, weightId)}
                />
              ) : null}
            </div>
          );
        })}
      </div>
      ) : null}
    </StepGroup>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { EmptyState } from "@/src/components/brand";
import { ErrorState, LoadingState, StepGroup, StepLayout } from "@/src/components/layouts";
import { TransactionShell, TransactionSummary } from "@/src/components/shells";
import { Alert, Button, ButtonLink, Icon, NumberStepper, TextField } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatDuration, formatLocalTime, formatMoney } from "@/src/lib/format";
import {
  CABIN_LABEL, countsLabel, DIRECTION_LABEL, draftKey, fieldId, MAX_NAME_LENGTH, passengerTypes, priceKey,
  priceLineLabel, readDraft, requestBody, selectionQuery, serverErrors, TYPE_HINT, TYPE_LABEL, validate, writeDraft,
  type BaggagePolicy, type Direction, type Flight, type Leg, type PassengerForm, type PassengerType, type Price, type Selection,
} from "./booking";
import styles from "./PassengerStep.module.css";

const STEPS = ["Passengers", "Seats", "Review", "Payment"];
const FORM_ID = "passengers-form";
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

/** Both flights and their airlines' bag limits, or why they can't be booked. */
async function loadLegs({ segments, counts }: Selection): Promise<Loaded> {
  const legs: Leg[] = [];
  for (const segment of segments) {
    let flight: Flight;
    try {
      flight = await api<Flight>(`/flights/${segment.flightId}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return { blocked: UNAVAILABLE };
      throw err;
    }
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
    const policy = await api<BaggagePolicy | undefined>(`/airlines/${flight.airline.id}/baggage-policy`);
    legs.push({
      direction: segment.direction,
      flight,
      cabin,
      maxBags: policy?.maxExtraBagsPerPassenger ?? 0,
      bagPriceMinor: policy?.extraBagPriceMinor ?? null,
    });
  }
  return { legs };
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
        return show({ tone: "warning", title: "This flight is busy right now.", body: "No seats have been held. Press Continue to try again." });
      case "VALIDATION_FAILED":
        return show({ tone: "danger", title: "These flights and passengers can't be booked together.", body: "No seats have been held. Search again to choose your flights.", link: searchAgain });
    }
    // A lost connection or server fault during the hold leaves its outcome unknown.
    show(
      stage === "holding"
        ? { tone: "danger", title: "We couldn't confirm whether your seats were held.", body: "Check your connection before trying again. Seats held without payment are released after 10 minutes." }
        : { tone: "danger", title: "We couldn't check your booking.", body: "No seats have been held. Check your connection and press Continue to try again." },
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setNotice(null);
    setFromServer({});
    setTouched((t) => new Set([...t, ...Object.keys(found)]));
    setSubmitted(Object.keys(found));
    if (!complete) return focusSummary();

    submitting.current = true;
    let stage: "checking" | "holding" = "checking";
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
          body: "Press Continue again to hold your seats. Nothing is held yet.",
        });
      } else {
        stage = "holding";
        setBusy(stage);
        const booking = await api<{ id: string }>("/flight-bookings", { body: request });
        writeDraft(() => sessionStorage, storageKey, null);
        // Replace, so Back can't return to this form and hold the seats twice.
        router.replace(`/book/flight/${booking.id}/seats`);
        return; // stay busy until the next step replaces this page
      }
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      showFailure(err, stage);
    }
    submitting.current = false;
    setBusy(null);
  }

  const summaryErrors = submitted
    .map((id) => ({ id, message: found[id] ?? fromServer[id] }))
    .filter((e) => e.message)
    .map((e) => ({ fieldId: e.id, message: `Passenger ${Number(/^p(\d+)-/.exec(e.id)?.[1] ?? 0) + 1}: ${e.message}` }));

  const [first] = legs;
  const route = `${first.flight.originAirport.city.name} ${roundTrip ? "⇄" : "→"} ${first.flight.destinationAirport.city.name}`;
  const total = price ? formatMoney(price.totalMinor, price.currency) : null;
  const waiting = !complete
    ? "Appears once every passenger's details are complete."
    : priceFailed === currentKey
      ? "We couldn't get the price. Press Continue to try again."
      : "Checking the price…";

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
                {flight.originAirport.code} → {flight.destinationAirport.code}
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
      lines={
        price
          ? price.lines.map((line) => ({ label: priceLineLabel(line, roundTrip), value: formatMoney(line.totalMinor, price.currency) }))
          : [{ label: "Price", value: <span className={styles.waiting}>{waiting}</span> }]
      }
      total={total ?? "—"}
    />
  );

  return (
    <Shell
      summary={summary}
      summaryLine={`${route} · ${countsLabel(selection.counts)}`}
      mobileTotal={total ?? "—"}
      mobileAction={<Button {...actionProps} form={FORM_ID}>Continue</Button>}
      backHref={`/flights/${first.flight.id}`}
    >
      <StepLayout
        id={FORM_ID}
        title="Who's travelling?"
        guidance="Enter each name and date of birth as they appear on the passport or ID."
        errors={summaryErrors}
        primaryAction={<Button {...actionProps}>Continue</Button>}
        onSubmit={onSubmit}
      >
        {notice ? (
          <Alert tone={notice.tone} title={notice.title} action={notice.link ? <Link href={notice.link.href}>{notice.link.label}</Link> : undefined}>
            {notice.body}
          </Alert>
        ) : null}
        {passengers.map((passenger, index) => (
          <PassengerFields
            key={index}
            index={index}
            type={types[index]}
            passenger={passenger}
            legs={legs}
            maxDate={departureDate < today ? departureDate : today}
            currency={price?.currency ?? quote?.price.currency}
            error={shownError}
            onBlur={touch}
            onChange={(change, id) => update(index, change, id)}
          />
        ))}
      </StepLayout>
    </Shell>
  );
}

type PassengerFieldsProps = {
  index: number;
  type: PassengerType;
  passenger: PassengerForm;
  legs: Leg[];
  maxDate: string;
  /** Known once the server has priced anything; bag prices are shown only then. */
  currency?: string;
  error: (id: string) => string | undefined;
  onBlur: (id: string) => void;
  onChange: (change: (p: PassengerForm) => PassengerForm, id: string) => void;
};

function PassengerFields({ index, type, passenger, legs, maxDate, currency, error, onBlur, onChange }: PassengerFieldsProps) {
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
      <TextField label="Date of birth" type="date" min="1900-01-01" max={maxDate} {...text("dateOfBirth")} />
      <TextField label="Passport or ID number" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={20} mono {...text("documentNumber")} />

      <div id={bagsId} tabIndex={-1} className={styles.bags}>
        <h2 className={styles.bagsTitle}>Bags</h2>
        {error(bagsId) ? (
          <p className={styles.bagsError}>
            <Icon name="error" size={16} />
            {error(bagsId)}
          </p>
        ) : null}
        {legs.map((leg) => {
          const bags = passenger.bags[leg.direction] ?? { count: 0, weight: "" };
          const weightId = fieldId(index, `weight-${leg.direction}`);
          const where = legs.length === 2 ? `${DIRECTION_LABEL[leg.direction]} flight` : "This flight";
          const { freeBagCount, maxWeightKgPerBag: limit } = leg.cabin;
          const allowance = freeBagCount
            ? `${freeBagCount} free ${freeBagCount === 1 ? "bag" : "bags"}, up to ${limit} kg each.`
            : "No free bags.";
          return (
            <div key={leg.direction} className={styles.leg}>
              <p className={styles.allowance}>
                <strong>{where}.</strong> {allowance}
                {leg.maxBags === 0 ? ` ${leg.flight.airline.name} doesn't sell extra bags.` : ""}
              </p>
              {leg.maxBags > 0 ? (
                <NumberStepper
                  label={legs.length === 2 ? `Extra bags, ${DIRECTION_LABEL[leg.direction].toLowerCase()}` : "Extra bags"}
                  help={`Up to ${leg.maxBags}${currency && leg.bagPriceMinor !== null ? `, ${formatMoney(leg.bagPriceMinor, currency)} each` : ""}`}
                  value={bags.count}
                  max={leg.maxBags}
                  // The weight starts at the cabin's limit and stays editable.
                  onChange={(count) => setBags(leg.direction, count, bags.weight || String(limit), bagsId)}
                />
              ) : null}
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
    </StepGroup>
  );
}

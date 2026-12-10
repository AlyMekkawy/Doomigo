"use client";

import { useEffect, useState } from "react";
import { EmptyState } from "@/src/components/brand";
import { DetailLayout, DetailSection, ErrorState, LoadingState, PageHeader } from "@/src/components/layouts";
import { Alert, Badge, ButtonLink, Card, RadioGroup, RouteLine } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatDuration, formatLocalTime, formatMoney } from "@/src/lib/format";
import { useSession } from "@/src/lib/session";
import {
  bookQuery, cabinTotal, CABIN_LABEL, daysLater, freeBags, plural, seatsNeeded, STATUS_NOTICE, tierLines, travelersLabel,
  type BaggagePolicy, type Flight, type Travelers,
} from "./flight";
import styles from "./Flight.module.css";

const toError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong."));
const NOT_FOUND = (
  <EmptyState icon="search" headingLevel={1} title="We can't find that flight" description="It may have been removed. Search for another flight." actions={<ButtonLink href="/flights" variant="primary">Search flights</ButtonLink>} />
);

/** What the server page loaded (page.tsx): the flight and its baggage policy, or the error as plain data. */
export type FlightInitial =
  | { flight: Flight; baggage: BaggagePolicy | null }
  | { error: { status: number; code: string; message: string } };

/**
 * C-03 · Flight details (FLT-17, GEN-06, ACC-10). `flightId` is null for a malformed URL.
 * Dynamic SSR (docs/RENDERING.md): seats left and prices change constantly, so the server loads them per request.
 */
export function FlightDetails({ flightId, travelers, initial }: { flightId: string | null; travelers: Travelers; initial: FlightInitial | null }) {
  if (!flightId || !initial) return <div className="dg-page">{NOT_FOUND}</div>;
  return <Loaded key={flightId} flightId={flightId} travelers={travelers} initial={initial} />;
}

function Loaded({ flightId, travelers, initial }: { flightId: string; travelers: Travelers; initial: FlightInitial }) {
  const [flight, setFlight] = useState<Flight | null>("flight" in initial ? initial.flight : null);
  // null: still loading or unavailable
  const [baggage, setBaggage] = useState<BaggagePolicy | null>("flight" in initial ? initial.baggage : null);
  const [error, setError] = useState<ApiError | null>(() => ("error" in initial ? new ApiError(initial.error.status, initial.error.code, initial.error.message) : null));
  const [version, setVersion] = useState(0);

  // The server loaded the flight; these run after "Try again".
  useEffect(() => {
    if (version === 0) return;
    let live = true;
    api<Flight>(`/flights/${flightId}`, { noRedirect: true })
      .then((f) => { if (live) { setFlight(f); setError(null); } })
      .catch((err: unknown) => { if (live) setError(toError(err)); });
    return () => { live = false; };
  }, [flightId, version]);

  const airlineId = flight?.airline.id;
  useEffect(() => {
    if (!airlineId || version === 0) return;
    let live = true;
    // An empty body means the airline sells no extra bags; a failure just leaves the baggage fee line out.
    api<BaggagePolicy>(`/airlines/${airlineId}/baggage-policy`, { noRedirect: true })
      .then((p) => { if (live) setBaggage(p ?? undefined); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [airlineId, version]);

  if (error?.status === 404) return <div className="dg-page">{NOT_FOUND}</div>;
  if (!flight) {
    return error
      ? <ErrorState title="We couldn't load this flight" onRetry={() => { setError(null); setVersion((v) => v + 1); }} />
      : <LoadingState label="Loading flight" />;
  }
  return <Details flight={flight} baggage={baggage} travelers={travelers} />;
}

function Details({ flight, baggage, travelers }: { flight: Flight; baggage: BaggagePolicy | null; travelers: Travelers }) {
  const { user } = useSession();
  const needed = seatsNeeded(travelers);
  const open = flight.status === "SCHEDULED";
  const fits = (seats: number) => seats >= needed;
  const firstFit = flight.cabins.find((c) => fits(c.seatsAvailable));
  const [chosen, setChosen] = useState<string | null>(null);
  const cabin = flight.cabins.find((c) => c.id === (chosen ?? firstFit?.id));

  const route = `${flight.originAirport.code} → ${flight.destinationAirport.code}`;
  const bookHref = cabin ? `/book/flight/passengers?${bookQuery(flight.id, cabin.id, travelers)}` : null;
  // A guest reads the page freely; booking asks them to sign in and brings them back here (ACC-10).
  const href = bookHref && user === null ? `/sign-in?next=${encodeURIComponent(bookHref)}` : bookHref;
  const money = (minor: number, currency: string) => formatMoney(minor, currency);
  // A return picked in search is priced at the next step; this card only knows this flight's fare.
  const withReturn = Boolean(travelers.returnFlightId);
  // Extra bags are charged in the booking's currency, which is the cabin's; only state it when every cabin agrees.
  const currencies = new Set(flight.cabins.map((c) => c.currency));
  const bagCurrency = currencies.size === 1 ? [...currencies][0] : null;
  const lastTier = Math.min(...flight.cancellationPolicy.tiers.map((t) => t.daysBeforeDeparture)); // only read when there are tiers
  const nextDay = daysLater(flight.departureLocal, flight.arrivalLocal);
  // shortcut: a plain link to search; carry route and travelers once C-02's search URL exists.
  const searchAgain = (variant: "primary" | "secondary") => <ButtonLink href="/flights" variant={variant}>Search flights</ButtonLink>;

  const book = (
    <Card className={styles.block}>
      <h3>Book this flight</h3>
      {open && cabin ? (
        <>
          <dl className={styles.rows}>
            <div><dt>Cabin</dt><dd>{CABIN_LABEL[cabin.cabinClass]}</dd></div>
            <div><dt>Travelers</dt><dd>{travelersLabel(travelers)}</dd></div>
          </dl>
          <p className={styles.total}><span>{withReturn ? "This flight's fare" : "Fare"}</span><strong>{money(cabinTotal(cabin, travelers), cabin.currency)}</strong></p>
          <p className={styles.note}>{withReturn ? "Before bags and your return flight. " : "Before bags. "}You choose passengers and bags next, and see the final price before you pay.</p>
          {href ? <ButtonLink href={href} variant="primary">{user === null ? "Sign in to book" : "Book this flight"}</ButtonLink> : null}
        </>
      ) : open ? (
        <>
          <p className={styles.note}>No cabin has {plural(needed, "seat")} left for {travelersLabel(travelers)}.</p>
          {searchAgain("primary")}
        </>
      ) : (
        <p className={styles.note}>This flight can&apos;t be booked.</p>
      )}
    </Card>
  );

  return (
    <div className="dg-page">
      <DetailLayout
        header={
          <PageHeader
            breadcrumbs={[{ label: "Flights", href: "/flights" }, { label: flight.flightNumber }]}
            overline={flight.airline.name}
            title={<span className="dg-mono">{route}</span>}
            meta={<span className={styles.badges}><span className="dg-mono">{flight.flightNumber}</span>{flight.status !== "SCHEDULED" ? <Badge tone="danger" icon="close">{flight.status === "CANCELLED" ? "Cancelled" : "Departed"}</Badge> : null}</span>}
          />
        }
        anchors={[{ id: "times", label: "Times" }, { id: "cabins", label: "Cabins" }, { id: "policies", label: "Policies" }]}
        aside={book}
        mobileBar={open && cabin && href ? (
          <>
            <span className={styles.barPrice}><strong>{money(cabinTotal(cabin, travelers), cabin.currency)}</strong><span>{withReturn ? "This flight, before bags" : `${travelersLabel(travelers)}, before bags`}</span></span>
            <ButtonLink href={href} variant="primary">{user === null ? "Sign in to book" : "Book"}</ButtonLink>
          </>
        ) : undefined}
      >
        {flight.status !== "SCHEDULED" ? <Alert tone="danger" title={STATUS_NOTICE[flight.status].title} action={searchAgain("primary")}>{STATUS_NOTICE[flight.status].body}</Alert> : null}

        <DetailSection id="times" title="Times">
          <Card className={styles.block}>
            <RouteLine
              from={flight.originAirport.code} to={flight.destinationAirport.code}
              departs={formatLocalTime(flight.departureLocal)}
              arrives={`${formatLocalTime(flight.arrivalLocal)}${nextDay > 0 ? ` +${nextDay}` : ""}`}
              summary={formatDuration(flight.durationMinutes)} travelled={flight.status === "DEPARTED"}
            />
            <div className={styles.ends}>
              <span className={styles.place}><strong>{flight.originAirport.city.name}</strong>{flight.originAirport.name} · {formatDate(flight.departureLocal)}</span>
              <span className={styles.place}><strong>{flight.destinationAirport.city.name}</strong>{flight.destinationAirport.name} · {formatDate(flight.arrivalLocal)}{nextDay > 0 ? ` (${plural(nextDay, "day")} later)` : ""}</span>
            </div>
          </Card>
          <p className={styles.note}>All times are local to each airport.</p>
        </DetailSection>

        <DetailSection id="cabins" title="Cabins and fares">
          <RadioGroup
            legend="Choose a cabin" hideLegend value={cabin?.id ?? ""} onChange={setChosen}
            options={flight.cabins.map((c) => ({
              value: c.id,
              disabled: !open || !fits(c.seatsAvailable),
              label: `${CABIN_LABEL[c.cabinClass]} · ${money(c.fares.adultMinor, c.currency)} per adult`,
              // Seat counts only matter while the flight can still be booked.
              description: `${!open ? "" : c.seatsAvailable === 0 ? "Sold out · " : fits(c.seatsAvailable) ? `${plural(c.seatsAvailable, "seat")} left · ` : `Only ${plural(c.seatsAvailable, "seat")} left, not enough for ${travelersLabel(travelers)} · `}${freeBags(c)} · child ${money(c.fares.childMinor, c.currency)} · infant ${money(c.fares.infantMinor, c.currency)}`,
            }))}
          />
        </DetailSection>

        <DetailSection id="policies" title="Baggage and cancellation">
          <Card className={styles.block}>
            <h3>Baggage</h3>
            <ul className={styles.list}>
              {flight.cabins.map((c) => <li key={c.id}>{CABIN_LABEL[c.cabinClass]}: {freeBags(c)}{c.freeBagCount ? " each" : ""}.</li>)}
              {baggage === undefined || baggage?.maxExtraBagsPerPassenger === 0 ? <li>{flight.airline.name} doesn&apos;t sell extra bags.</li> : baggage ? <li>Extra bags{bagCurrency ? ` ${money(baggage.extraBagPriceMinor, bagCurrency)} each` : ""}, up to {plural(baggage.maxExtraBagsPerPassenger, "extra bag")} per passenger.</li> : null}
            </ul>
          </Card>
          <Card className={styles.block}>
            <h3>Cancellation</h3>
            {flight.cancellationPolicy.refundable && flight.cancellationPolicy.tiers.length ? (
              <ul className={styles.list}>
                {tierLines(flight.cancellationPolicy.tiers).map((line) => <li key={line}>{line}</li>)}
                {lastTier > 0 ? <li>Closer to departure than that: no refund.</li> : null}
              </ul>
            ) : <p>Non-refundable. {flight.airline.name} doesn&apos;t refund cancellations.</p>}
            <p className={styles.note}>You&apos;ll be asked to accept these policies before you pay.</p>
          </Card>
        </DetailSection>
      </DetailLayout>
    </div>
  );
}

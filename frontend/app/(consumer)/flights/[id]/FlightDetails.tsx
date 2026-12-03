"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { EmptyState } from "@/src/components/brand";
import { DetailLayout, DetailSection, ErrorState, LoadingState, PageHeader } from "@/src/components/layouts";
import { Alert, Badge, ButtonLink, Card, RadioGroup } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatDuration, formatLocalTime, formatMoney } from "@/src/lib/format";
import { useSession } from "@/src/lib/session";
import {
  bookQuery, cabinTotal, CABIN_LABEL, plural, seatsNeeded, STATUS_NOTICE, travelersLabel,
  type BaggagePolicy, type Flight, type Travelers,
} from "./flight";
import styles from "./Flight.module.css";

const toError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong."));
const NOT_FOUND = (
  <EmptyState icon="search" headingLevel={1} title="We can't find that flight" description="It may have been removed. Search for another flight." actions={<ButtonLink href="/flights" variant="primary">Search flights</ButtonLink>} />
);

/** C-03 · Flight details (FLT-17, GEN-06, ACC-10). `flightId` is null for a malformed URL. */
export function FlightDetails({ flightId, travelers }: { flightId: string | null; travelers: Travelers }) {
  if (!flightId) return <div className="dg-page">{NOT_FOUND}</div>;
  return <Loaded key={flightId} flightId={flightId} travelers={travelers} />;
}

function Loaded({ flightId, travelers }: { flightId: string; travelers: Travelers }) {
  const [flight, setFlight] = useState<Flight | null>(null);
  const [baggage, setBaggage] = useState<BaggagePolicy | null>(null); // null: still loading or unavailable
  const [error, setError] = useState<ApiError | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    api<Flight>(`/flights/${flightId}`, { noRedirect: true })
      .then((f) => { if (live) { setFlight(f); setError(null); } })
      .catch((err: unknown) => { if (live) setError(toError(err)); });
    return () => { live = false; };
  }, [flightId, version]);

  const airlineId = flight?.airline.id;
  useEffect(() => {
    if (!airlineId) return;
    let live = true;
    // An empty body means the airline sells no extra bags; a failure just leaves the baggage fee line out.
    api<BaggagePolicy>(`/airlines/${airlineId}/baggage-policy`, { noRedirect: true })
      .then((p) => { if (live) setBaggage(p ?? undefined); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [airlineId]);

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

  const book = (
    <Card className={styles.block}>
      <h3>Book this flight</h3>
      {open && cabin ? (
        <>
          <dl className={styles.rows}>
            <div><dt>Cabin</dt><dd>{CABIN_LABEL[cabin.cabinClass]}</dd></div>
            <div><dt>Travelers</dt><dd>{travelersLabel(travelers)}</dd></div>
          </dl>
          <p className={styles.total}><span>Fare</span><strong>{money(cabinTotal(cabin, travelers), cabin.currency)}</strong></p>
          <p className={styles.note}>Before bags. You choose passengers and bags next, and see the final price before you pay.</p>
          {href ? <ButtonLink href={href} variant="primary">{user === null ? "Sign in to book" : "Book this flight"}</ButtonLink> : null}
        </>
      ) : open ? (
        <p className={styles.note}>No cabin has {plural(needed, "seat")} left for {travelersLabel(travelers)}. <Link href="/flights">Search another flight</Link>.</p>
      ) : (
        <p className={styles.note}>This flight can&apos;t be booked.</p>
      )}
    </Card>
  );

  return (
    <DetailLayout
      header={
        <PageHeader
          breadcrumbs={[{ label: "Flights", href: "/flights" }, { label: flight.flightNumber }]}
          overline={flight.airline.name}
          title={route}
          meta={<span className={styles.badges}><span>{flight.flightNumber}</span>{flight.status !== "SCHEDULED" ? <Badge tone="danger" icon="close">{flight.status === "CANCELLED" ? "Cancelled" : "Departed"}</Badge> : null}</span>}
        />
      }
      anchors={[{ id: "times", label: "Times" }, { id: "cabins", label: "Cabins" }, { id: "policies", label: "Policies" }]}
      aside={book}
      mobileBar={open && cabin && href ? <ButtonLink href={href} variant="primary">{`${user === null ? "Sign in to book" : "Book"} · ${money(cabinTotal(cabin, travelers), cabin.currency)}`}</ButtonLink> : undefined}
    >
      {flight.status !== "SCHEDULED" ? <Alert tone="danger" title={STATUS_NOTICE[flight.status].title}>{STATUS_NOTICE[flight.status].body}</Alert> : null}

      <DetailSection id="times" title="Times">
        <Card className={styles.times}>
          <div className={styles.end}>
            <span className={styles.time}>{formatLocalTime(flight.departureLocal)}</span>
            <strong>{flight.originAirport.code} · {flight.originAirport.city.name}</strong>
            <span className={styles.place}>{flight.originAirport.name} · {formatDate(flight.departureLocal)}</span>
          </div>
          <div className={styles.mid}><span>{formatDuration(flight.durationMinutes)}</span><span aria-hidden="true">→</span></div>
          <div className={styles.end}>
            <span className={styles.time}>{formatLocalTime(flight.arrivalLocal)}</span>
            <strong>{flight.destinationAirport.code} · {flight.destinationAirport.city.name}</strong>
            <span className={styles.place}>{flight.destinationAirport.name} · {formatDate(flight.arrivalLocal)}</span>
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
            description: `${c.seatsAvailable === 0 ? "Sold out" : fits(c.seatsAvailable) ? `${plural(c.seatsAvailable, "seat")} left` : `Only ${plural(c.seatsAvailable, "seat")} left, not enough for ${travelersLabel(travelers)}`} · ${c.freeBagCount} free ${c.freeBagCount === 1 ? "bag" : "bags"} up to ${c.maxWeightKgPerBag} kg · child ${money(c.fares.childMinor, c.currency)} · infant ${money(c.fares.infantMinor, c.currency)}`,
          }))}
        />
      </DetailSection>

      <DetailSection id="policies" title="Baggage and cancellation">
        <Card className={styles.block}>
          <h3>Baggage</h3>
          <ul className={styles.list}>
            {flight.cabins.map((c) => <li key={c.id}>{CABIN_LABEL[c.cabinClass]}: {c.freeBagCount} free {c.freeBagCount === 1 ? "bag" : "bags"}, up to {c.maxWeightKgPerBag} kg each.</li>)}
            {baggage === undefined ? <li>{flight.airline.name} doesn&apos;t sell extra bags.</li> : baggage ? <li>Extra bags {money(baggage.extraBagPriceMinor, flight.cabins[0]?.currency ?? "EGP")} each, up to {plural(baggage.maxExtraBagsPerPassenger, "extra bag")} per passenger.</li> : null}
          </ul>
        </Card>
        <Card className={styles.block}>
          <h3>Cancellation</h3>
          {flight.cancellationPolicy.refundable && flight.cancellationPolicy.tiers.length ? (
            <ul className={styles.list}>
              {flight.cancellationPolicy.tiers.map((t) => <li key={t.daysBeforeDeparture}>{t.daysBeforeDeparture}+ days before departure: {t.refundPercent}% refund.</li>)}
              <li>Closer to departure than that: no refund.</li>
            </ul>
          ) : <p>Non-refundable. {flight.airline.name} doesn&apos;t refund cancellations.</p>}
          <p className={styles.note}>You&apos;ll be asked to accept these policies before you pay.</p>
        </Card>
      </DetailSection>
    </DetailLayout>
  );
}

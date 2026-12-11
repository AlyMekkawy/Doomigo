"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, use, useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { EmptyState } from "@/src/components/brand";
import { ErrorState, LoadingState, PageHeader, Pagination, SearchLayout, FilterGroup } from "@/src/components/layouts";
import {
  AirportPicker, Alert, Button, Card, RouteLine, routeText, SegmentedControl, Select, TextField, useAirports, type Airport,
} from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatDuration, formatLocalTime, formatMoney, minutesBetween } from "@/src/lib/format";
import { useSession } from "@/src/lib/session";
import { useToday } from "@/src/lib/useToday";
import { bookQuery } from "./[id]/flight";
import {
  CABIN_LABEL, CABINS, cabinTotal, countValue, daysLater, isRoundTrip, isRunnable, PAGE_SIZE, plural, searchHref, SORTS, travelersLabel, validate,
  type Cabin, type Paged, type Response, type Result, type Search,
} from "./search";
import styles from "./Search.module.css";

/** What the server's search returned (page.tsx); the error is plain data because it crosses to the client. */
export type SearchOutcome = { data: Response } | { error: { status: number; code: string; message: string } };
type Shown = { data: Response; error?: never } | { error: ApiError; data?: never };
/** A chosen flight and cabin, with what the trip bar says about it (the card may be on another page by then). */
type Pick = { flightId: string; cabinId: string; label: string; totalMinor: number; currency: string };
type Focus = "results" | "outbound" | "return";
type Picks = { out: Pick | null; back: Pick | null };

/** The airport named by a code in the URL, so the picker can show it. A failure leaves the picker empty. */
async function airportFor(code: string): Promise<Airport | null> {
  if (!code) return null;
  try {
    const { items } = await api<{ items: Airport[] }>("/airports", { query: { q: code, limit: 8 } });
    return items.find((a) => a.iataCode === code) ?? null;
  } catch {
    return null;
  }
}

/**
 * C-02 · Flight search and results (FLT-11, FLT-12, FLT-15, GEN-05, GEN-06). All state lives in the URL.
 * Dynamic SSR, streamed (docs/RENDERING.md): the server starts the search and the page shows at once,
 * with "Searching" until the results arrive. `results` is null when there is nothing to search yet.
 */
export function FlightSearch({ search, results }: { search: Search; results: Promise<SearchOutcome> | null }) {
  // Picks outlive a page change or a re-sort (the keyed page below remounts), but not a change to what's searched.
  const criteria = searchHref({ ...search, page: 1, rpage: 1, sort: "" });
  const [picks, setPicks] = useState<Picks & { criteria: string }>({ criteria, out: null, back: null });
  const current = picks.criteria === criteria ? picks : { criteria, out: null, back: null };
  const pick = (patch: Partial<Picks>) => setPicks({ ...current, ...patch });
  // After a page change, focus goes to the list that paged once it has loaded, not back to the top of the page.
  const focusAfterRef = useRef<Focus | null>(null);
  const props = { search, picks: current, onPick: pick, focusAfterRef };
  // A new URL (back button, a shared link) starts the page afresh from it.
  const key = searchHref(search);
  if (!results) return <Searching key={key} {...props} outcome={null} />;
  // shortcut: the form remounts when the results arrive, so typing during the search is reset; lift the
  // draft above the boundary if searches get slow enough for that to matter.
  return (
    <Suspense key={key} fallback={<Searching {...props} outcome={null} />}>
      <Streamed results={results} {...props} />
    </Suspense>
  );
}

type SearchingProps = { search: Search; picks: Picks; onPick: (patch: Partial<Picks>) => void; focusAfterRef: RefObject<Focus | null> };

function Streamed({ results, ...props }: SearchingProps & { results: Promise<SearchOutcome> }) {
  return <Searching {...props} outcome={use(results)} />;
}

function Searching({ search, picks, onPick, focusAfterRef, outcome }: SearchingProps & { outcome: SearchOutcome | null }) {
  const router = useRouter();
  const { user } = useSession();
  const runnable = isRunnable(search);

  // The form is a draft until Search is pressed; the URL is what was searched.
  const [draft, setDraft] = useState<Search>(search);
  const [from, setFrom] = useState<Airport | null>(null);
  const [to, setTo] = useState<Airport | null>(null);
  const today = useToday();
  const [roundTrip, setRoundTrip] = useState(Boolean(search.ret));
  const [touched, setTouched] = useState(false);

  const set = (patch: Partial<Search>) => setDraft((d) => ({ ...d, ...patch }));

  useEffect(() => {
    let live = true;
    void Promise.all([airportFor(search.from), airportFor(search.to)]).then(([a, b]) => { if (live) { setFrom(a); setTo(b); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draftWith = { ...draft, ret: roundTrip ? draft.ret : "" };
  const errors = touched ? validate({ ...draftWith, ret: roundTrip ? draft.ret : "" }) : {};
  const needsReturn = roundTrip && !draft.ret;

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    const found = validate(draftWith);
    if (Object.keys(found).length || needsReturn) return;
    router.push(searchHref({ ...draftWith, page: 1, rpage: 1 }));
  }

  const go = (patch: Partial<Search>) => router.push(searchHref({ ...search, page: 1, rpage: 1, ...patch }));
  const toPage = (patch: { page: number } | { rpage: number }, focus: Focus) => {
    focusAfterRef.current = focus;
    router.push(searchHref({ ...search, ...patch }), { scroll: false });
  };
  const shown: Shown | null = !outcome ? null : "data" in outcome ? { data: outcome.data } : { error: new ApiError(outcome.error.status, outcome.error.code, outcome.error.message) };
  const data = shown?.data;

  useEffect(() => {
    if (!outcome || !focusAfterRef.current) return;
    document.getElementById(focusAfterRef.current)?.focus();
    focusAfterRef.current = null;
  }, [outcome, focusAfterRef]);

  // Where a chosen flight and cabin leads: T-01, or sign-in first for a guest (ACC-10).
  const continueHref = (out: Pick, back?: Pick) => {
    const travelers = { adults: search.adults, children: search.children, infants: search.infants, ...(back ? { returnFlightId: back.flightId, returnCabinId: back.cabinId } : {}) };
    const target = `/book/flight/passengers?${bookQuery(out.flightId, out.cabinId, travelers)}`;
    return user === null ? `/sign-in?next=${encodeURIComponent(target)}` : target;
  };
  const detailsHref = (id: string) => {
    const query = new URLSearchParams({ adults: String(search.adults), children: String(search.children), infants: String(search.infants) });
    return `/flights/${id}?${query}`;
  };

  // Fares come in the booking currency; name it once results show it, rather than guess.
  const currency = data ? (isRoundTrip(data) ? [...data.outbound.items, ...data.return.items] : data.items)[0]?.cabins[0]?.currency : undefined;

  const summary = (
    <Card>
      <form className={styles.form} onSubmit={submit} noValidate aria-label="Search flights">
        <SegmentedControl
          legend="Trip type" value={roundTrip ? "round" : "one"}
          onChange={(v) => { setRoundTrip(v === "round"); if (v === "one") set({ ret: "" }); }}
          options={[{ value: "one", label: "One way" }, { value: "round", label: "Round trip" }]}
        />
        <div className={styles.grid}>
          <AirportPicker label="From" value={from} error={errors.from} onChange={(a) => { setFrom(a); set({ from: a?.iataCode ?? "" }); }} />
          <AirportPicker label="To" value={to} error={errors.to} onChange={(a) => { setTo(a); set({ to: a?.iataCode ?? "" }); }} />
          <TextField label="Depart" type="date" min={today || undefined} value={draft.depart} error={errors.depart} onChange={(e) => set({ depart: e.target.value, ret: draft.ret && e.target.value > draft.ret ? "" : draft.ret })} />
          {roundTrip ? <TextField label="Return" type="date" min={draft.depart || today || undefined} value={draft.ret} error={errors.ret ?? (touched && needsReturn ? "Choose a return date, or switch to one way." : undefined)} onChange={(e) => set({ ret: e.target.value })} /> : null}
        </div>
        <div className={styles.grid}>
          <div className={styles.counts}>
            <CountField label="Adults" min={1} max={9} value={draft.adults} error={errors.adults} onChange={(adults) => set({ adults })} />
            <CountField label="Children" hint="2–11" min={0} max={8} value={draft.children} onChange={(children) => set({ children })} />
            <CountField label="Infants" hint="under 2" min={0} max={9} value={draft.infants} error={errors.infants} onChange={(infants) => set({ infants })} />
          </div>
          <Select label="Cabin" options={CABINS.map((c) => ({ value: c.value, label: c.label }))} value={draft.cabin} onChange={(e) => set({ cabin: e.target.value as Search["cabin"] })} />
        </div>
        <div className={styles.actions}><Button type="submit" variant="primary" iconStart="search">Search flights</Button></div>
      </form>
    </Card>
  );

  const filters = (
    <FilterGroup legend="Price per person">
      <PriceFilter key={`${search.min}-${search.max}`} min={search.min} max={search.max} currency={currency} onApply={(min, max) => go({ min, max })} />
    </FilterGroup>
  );
  const activeFilters = [
    ...(search.min || search.max ? [{ id: "price", label: `Price${currency ? ` (${currency})` : ""} ${search.min ? `from ${search.min}` : ""}${search.min && search.max ? " " : ""}${search.max ? `up to ${search.max}` : ""}`, onRemove: () => go({ min: "", max: "" }) }] : []),
    ...(search.cabin ? [{ id: "cabin", label: CABIN_LABEL[search.cabin], onRemove: () => go({ cabin: "" }) }] : []),
  ];

  const total = data && !isRoundTrip(data) ? data.total : 0; // a round trip pages each list under it
  const count = data ? (isRoundTrip(data) ? `${data.outbound.total} outbound · ${data.return.total} return` : plural(data.total, "flight")) : runnable ? (shown?.error ? "Search failed" : "Searching") : "Search to see flights";

  let body;
  if (!runnable) {
    body = <EmptyState compact icon="plane" title="Where to?" description="Choose where you're flying from and to, and a date, to see flights." />;
  } else if (!shown) {
    body = <LoadingState label="Searching flights" />;
  } else if (shown.error) {
    const bad = shown.error.status === 400;
    body = bad
      ? <Alert tone="danger" title="Check your search">{shown.error.message}</Alert>
      : <ErrorState title="We couldn't search flights" onRetry={() => router.refresh()} />;
  } else if (data && isRoundTrip(data)) {
    body = (
      <div className={styles.lists}>
        <Section id="outbound" title={`Outbound · ${search.from} → ${search.to} · ${formatDate(search.depart)}`} paged={data.outbound} search={search} pick={picks.out} onPick={(out) => onPick({ out })} detailsHref={detailsHref} page={search.page} onPage={(page) => toPage({ page }, "outbound")} />
        <ReturnSection title={`Return · ${search.to} → ${search.from} · ${formatDate(search.ret)}`} paged={data.return} search={search} picks={picks} onPick={(back) => onPick({ back })} continueHref={continueHref} detailsHref={detailsHref} page={search.rpage} onPage={(rpage) => toPage({ rpage }, "return")} />
      </div>
    );
  } else if (data) {
    body = data.items.length === 0
      ? <EmptyState compact icon="search" title="No flights found" description="Try other dates or airports, another cabin, or a wider price range." />
      : <ul className={styles.list} aria-label="Flights">{data.items.map((r) => <FlightCard key={r.id} r={r} search={search} detailsHref={detailsHref} onSelect={(p) => router.push(continueHref(p))} />)}</ul>;
  }

  return (
    <div className={styles.page}>
      <PageHeader title="Flights" meta="Search one-way or round-trip flights. Times are local to each airport." />
      <SearchLayout
        summary={summary}
        filters={filters}
        resultsLabel={count}
        activeFilters={activeFilters}
        onClearFilters={() => go({ min: "", max: "", cabin: "" })}
        sort={<Select label="Sort by" options={SORTS.map((s) => ({ value: s.value, label: s.label }))} value={search.sort} onChange={(e) => go({ sort: e.target.value as Search["sort"] })} />}
        showResultsLabel="Show flights"
      >
        <div id="results" tabIndex={-1} className={styles.results}>{body}</div>
        {data && total > PAGE_SIZE ? <Pagination page={search.page} pageSize={PAGE_SIZE} total={total} onPageChange={(page) => toPage({ page }, "results")} /> : null}
      </SearchLayout>
    </div>
  );
}

/** A passenger count that keeps what's typed ("" while retyping) and only passes on a whole number in range. */
function CountField({ label, hint, min, max, value, error, onChange }: { label: string; hint?: string; min: number; max: number; value: number; error?: string; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  return (
    <TextField
      label={label} hint={hint} type="number" inputMode="numeric" min={min} max={max} value={text} error={error}
      onChange={(e) => {
        setText(e.target.value);
        const n = countValue(e.target.value, min, max);
        if (n !== null) onChange(n);
      }}
      onBlur={() => setText(String(value))} // an empty or out-of-range entry falls back to the last good count
    />
  );
}

function PriceFilter({ min, max, currency, onApply }: { min: string; max: string; currency?: string; onApply: (min: string, max: string) => void }) {
  const [lo, setLo] = useState(min);
  const [hi, setHi] = useState(max);
  const bad = lo && hi && Number(lo) > Number(hi);
  // Applied on leaving a field too: the phone sheet's "Show flights" only closes it, and must not drop what was typed.
  const apply = () => { if (!bad && (lo !== min || hi !== max)) onApply(lo, hi); };
  return (
    <form className={styles.filterBox} noValidate onSubmit={(e) => { e.preventDefault(); apply(); }}>
      <TextField label={currency ? `Lowest (${currency})` : "Lowest"} optional inputMode="numeric" value={lo} onBlur={apply} onChange={(e) => setLo(e.target.value.replace(/\D/g, ""))} />
      <TextField label={currency ? `Highest (${currency})` : "Highest"} optional inputMode="numeric" value={hi} onBlur={apply} error={bad ? "The lowest price can't be above the highest." : undefined} onChange={(e) => setHi(e.target.value.replace(/\D/g, ""))} />
      <Button type="submit" variant="secondary">Apply</Button>
    </form>
  );
}

function Section({ id, title, paged, search, pick, onPick, detailsHref, page, onPage }: { id: Focus; title: string; paged: Paged; search: Search; pick: Pick | null; onPick: (p: Pick) => void; detailsHref: (id: string) => string; page: number; onPage: (page: number) => void }) {
  return (
    <section id={id} tabIndex={-1} className={styles.section} aria-label={title}>
      <h2>{title}</h2>
      {paged.items.length === 0
        ? <EmptyState compact icon="search" title="No flights found" description="Try another date, cabin or price range." />
        : <ul className={styles.list}>{paged.items.map((r) => <FlightCard key={r.id} r={r} search={search} detailsHref={detailsHref} chosen={pick?.flightId === r.id ? pick.cabinId : null} onSelect={onPick} selectLabel="Choose" />)}</ul>}
      {paged.total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={paged.total} onPageChange={onPage} /> : null}
    </section>
  );
}

/** The return list: picking a cabin here completes the trip and shows the continue bar. */
function ReturnSection({ title, paged, search, picks, onPick, continueHref, detailsHref, page, onPage }: { title: string; paged: Paged; search: Search; picks: Picks; onPick: (p: Pick) => void; continueHref: (out: Pick, back?: Pick) => string; detailsHref: (id: string) => string; page: number; onPage: (page: number) => void }) {
  const router = useRouter();
  const { out: outPick, back: backPick } = picks;
  return (
    <>
      <Section id="return" title={title} paged={paged} search={search} pick={backPick} onPick={onPick} detailsHref={detailsHref} page={page} onPage={onPage} />
      <div className={styles.bar} role="region" aria-label="Your trip">
        {outPick || backPick ? (
          <ul>
            <li>Outbound: {outPick ? outPick.label : "not chosen yet"}</li>
            <li>Return: {backPick ? backPick.label : "not chosen yet"}</li>
            {outPick && backPick && outPick.currency === backPick.currency ? <li><strong>{formatMoney(outPick.totalMinor + backPick.totalMinor, outPick.currency)}</strong> for {travelersLabel(search)}, before bags</li> : null}
          </ul>
        ) : <span>Choose an outbound and a return flight to continue.</span>}
        {outPick && backPick ? <Button variant="primary" onClick={() => router.push(continueHref(outPick, backPick))}>Continue</Button> : <Button variant="primary" disabled>Continue</Button>}
      </div>
    </>
  );
}

function FlightCard({ r, search, detailsHref, onSelect, chosen, selectLabel = "Select" }: { r: Result; search: Search; detailsHref: (id: string) => string; onSelect: (p: Pick) => void; chosen?: string | null; selectLabel?: string }) {
  const airports = useAirports();
  const needed = search.adults + search.children;
  const solo = search.adults === 1 && !search.children && !search.infants;
  const choose = (c: Cabin) => onSelect({
    flightId: r.id, cabinId: c.id, totalMinor: cabinTotal(c, search), currency: c.currency,
    label: `${r.airline.name} ${r.flightNumber} · ${formatLocalTime(r.departureLocal)} · ${routeText(airports, r.originAirportId, r.destinationAirportId)} · ${CABIN_LABEL[c.cabinClass]}`,
  });
  return (
    <li>
      <Card className={styles.card}>
        <div className={styles.head}>
          <span>{r.airline.name} · <span className="dg-mono">{r.flightNumber}</span></span>
          <Link href={detailsHref(r.id)}>Flight details</Link>
        </div>
        <RouteLine from={r.originAirportId} to={r.destinationAirportId} departs={formatLocalTime(r.departureLocal)} arrives={formatLocalTime(r.arrivalLocal)} arrivesDaysLater={daysLater(r.departureLocal, r.arrivalLocal)} summary={formatDuration(minutesBetween(r.departureUtc, r.arrivalUtc))} />
        <ul className={styles.cabins} aria-label="Cabins">
          {r.cabins.filter((c) => c.seatsAvailable >= needed).map((c) => (
            <li key={c.id} className={styles.cabin}>
              <strong>{CABIN_LABEL[c.cabinClass]}</strong>
              <span className={styles.price}>{formatMoney(c.fares.adultMinor, c.currency)}</span>
              <span className={styles.sub}>{solo ? "per adult" : `per adult · ${formatMoney(cabinTotal(c, search), c.currency)} for ${travelersLabel(search)}`}</span>
              <span className={styles.sub}>{c.seatsAvailable <= 5 ? `Only ${plural(c.seatsAvailable, "seat")} left · ` : ""}{c.freeBagCount ? `${plural(c.freeBagCount, "free bag")} (${c.maxWeightKgPerBag} kg)` : "No free checked bags"}</span>
              {/* Chosen is shown by the check and pressed state, so the trip bar's Continue stays the one primary. */}
              <Button variant="secondary" iconStart={chosen === c.id ? "check" : undefined} aria-pressed={chosen === undefined ? undefined : chosen === c.id} onClick={() => choose(c)}>{chosen === c.id ? "Chosen" : selectLabel}</Button>
            </li>
          ))}
        </ul>
      </Card>
    </li>
  );
}

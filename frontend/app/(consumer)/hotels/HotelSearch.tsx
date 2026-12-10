"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, use, useEffect, useState, useTransition, type KeyboardEvent, type ReactNode } from "react";
import { EmptyState, PlaneLoader } from "@/src/components/brand";
import { FilterGroup, PageHeader, Pagination, SearchLayout, type ActiveFilter } from "@/src/components/layouts";
import { Alert, Button, Card, RadioGroup, Select, Skeleton, SkeletonGroup, SkeletonText, TextField, type City } from "@/src/components/ui";
import { formatDateRange, formatMoney } from "@/src/lib/format";
import { HotelCard, type HotelResult } from "./HotelCard";
import { DATES_ID, SearchForm } from "./SearchForm";
import {
  apiQuery,
  fractionDigits,
  fromMinor,
  hotelsHref,
  isSearchable,
  MAX_AMOUNT_MINOR,
  nightsBetween,
  PAGE_SIZE,
  toInt,
  toMinor,
  type HotelQuery,
} from "./hotel-query";
import styles from "./hotels.module.css";

export type SearchPage = { items: HotelResult[]; page: number; limit: number; total: number };
/** What the server's search returned (page.tsx). `moved`: the page was past the end, so show `href` instead. */
export type Outcome =
  | { kind: "ready"; data: SearchPage }
  | { kind: "invalid"; details: Record<string, string> }
  | { kind: "error"; offline: boolean }
  | { kind: "moved"; href: string };

const SORTS = [
  { value: "NAME:ASC", label: "Name, A to Z" },
  { value: "NAME:DESC", label: "Name, Z to A" },
  { value: "PRICE:ASC", label: "Price, low to high" },
  { value: "PRICE:DESC", label: "Price, high to low" },
  { value: "RATING:DESC", label: "Rating, high to low" },
  { value: "RATING:ASC", label: "Rating, low to high" },
];
const DEFAULT_SORT = "NAME:ASC";

const RATINGS = [
  { value: "", label: "Any rating" },
  { value: "3", label: "3 and up" },
  { value: "4", label: "4 and up" },
  { value: "4.5", label: "4.5 and up" },
];

/** API error keys shown next to a control (the form or the price filter); the rest go in the results Alert. */
const SHOWN_ON_FIELDS = new Set(["cityId", "countryCode", "checkInDate", "checkOutDate", "minPriceMinor", "maxPriceMinor"]);

const isWhole = (value: string | undefined): value is string => Boolean(value && /^\d+$/.test(value));
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

/**
 * The API's validation messages name its fields ("maxPriceMinor must ..."); travelers get the page's own
 * words instead (09-components). Anything else in the link can't be fixed on this page: say so plainly.
 */
function friendlyErrors(details: Record<string, string>, query: HotelQuery): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of Object.keys(details)) {
    if (field === "cityId") out.cityId = "Choose a city from the list";
    else if (field === "countryCode") out.countryCode = "Choose a country";
    else if (field === "checkInDate") out.checkInDate = "Choose today or a later date";
    else if (field === "checkOutDate") out.checkOutDate = "Choose a check-out date after check-in";
    else if (field === "maxPriceMinor" && isWhole(query.minPriceMinor) && isWhole(query.maxPriceMinor) && Number(query.maxPriceMinor) < Number(query.minPriceMinor)) {
      out.maxPriceMinor = "Make the max at least the min";
    } else if (field === "minPriceMinor" || field === "maxPriceMinor") out[field] = "Enter an amount, like 1200";
    else out.other = "This link has a search setting we don't recognise. Clear the filters, or search again.";
  }
  return out;
}

type Props = { query: HotelQuery; initialCity: City | null; trip: { id: string; title: string } | null };

/**
 * C-04 · Hotel search and results (A3): editable summary, filters, sort, results with every state.
 * Dynamic SSR, streamed (docs/RENDERING.md): the server starts the search (`results`, null when there's
 * nothing to search) and the page renders at once. Later searches are transitions, so the last results
 * stay on screen, dimmed, until the new ones arrive.
 */
export function HotelSearch({ results, ...props }: Props & { results: Promise<Outcome | null> }) {
  // shortcut: on a first visit with a search, the form remounts when the results arrive, so typing
  // meanwhile is reset; lift the form state above the boundary if searches get slow enough to matter.
  return (
    <Suspense fallback={<HotelSearchView {...props} served={null} waiting />}>
      <Streamed results={results} {...props} />
    </Suspense>
  );
}

function Streamed({ results, ...props }: Props & { results: Promise<Outcome | null> }) {
  return <HotelSearchView {...props} served={use(results)} waiting={false} />;
}

function HotelSearchView({ query, initialCity, trip, served, waiting }: Props & { served: Outcome | null; waiting: boolean }) {
  const router = useRouter();
  const [searching, startTransition] = useTransition();
  // Which navigation the slow-loading timers belong to, so an old timer never shows on a newer search.
  const [navigation, setNavigation] = useState(0);
  const [slow, setSlow] = useState<{ navigation: number; level: 1 | 2 } | null>(null);
  // The currency of the last results, for the price filter's hint and chips (prices all share it).
  const [knownCurrency, setKnownCurrency] = useState<string>();
  const latestCurrency = served?.kind === "ready" ? served.data.items[0]?.currency : undefined;
  if (latestCurrency && latestCurrency !== knownCurrency) setKnownCurrency(latestCurrency);

  const searchable = isSearchable(query);
  const request = searchable ? apiQuery(query) : null;

  // 07-motion: nothing under 300ms, skeletons to 2s, then the plane loader with a sentence.
  const loading = waiting || searching;
  useEffect(() => {
    if (!loading) return;
    const skeleton = setTimeout(() => setSlow({ navigation, level: 1 }), 300);
    const plane = setTimeout(() => setSlow({ navigation, level: 2 }), 2000);
    return () => {
      clearTimeout(skeleton);
      clearTimeout(plane);
    };
  }, [loading, navigation]);

  // Past the last page (an old link): show the last page instead.
  const moved = served?.kind === "moved" ? served.href : null;
  useEffect(() => {
    if (moved) router.replace(moved);
  }, [moved, router]);

  /** Re-renders the server page (a new URL, or the same search again), showing the loading states meanwhile. */
  function navigate(change: () => void) {
    setNavigation((n) => n + 1);
    startTransition(change);
  }

  const outcome = loading || served?.kind === "moved" ? null : served;
  // While a filter, sort or page change loads, the last results stay on screen (dimmed) instead of blanking.
  const previous = searching && served?.kind === "ready" ? served : null;
  const data = outcome?.kind === "ready" ? outcome.data : null;
  const details = outcome?.kind === "invalid" ? friendlyErrors(outcome.details, query) : {};
  const currency = data?.items[0]?.currency ?? knownCurrency;

  /**
   * Changes the URL: a new search or page adds a history entry (push); filters and sort replace it.
   * Any change goes back to page 1 unless it sets the page. The same search again simply runs again.
   */
  function go(patch: HotelQuery, how: "push" | "replace") {
    const href = hotelsHref({ ...query, ...patch, page: patch.page });
    if (href === hotelsHref(query)) return navigate(() => router.refresh());
    navigate(() => (how === "push" ? router.push(href) : router.replace(href, { scroll: false })));
  }

  const clearFilters = () => go({ minPriceMinor: undefined, maxPriceMinor: undefined, minRating: undefined }, "replace");

  // ---------- Filters, chips and sort ----------

  const money = (minor: string) => (currency && isWhole(minor) ? formatMoney(Number(minor), currency) : minor);
  const activeFilters: ActiveFilter[] = [];
  if (query.minPriceMinor || query.maxPriceMinor) {
    const { minPriceMinor: min, maxPriceMinor: max } = query;
    activeFilters.push({
      id: "price",
      // Without a currency yet, the amounts can't be shown in it: name the filter so it can still be removed.
      label: !currency ? "Price filter" : min && max ? `${money(min)}–${money(max)} per night` : min ? `From ${money(min)} per night` : `Up to ${money(max!)} per night`,
      onRemove: () => go({ minPriceMinor: undefined, maxPriceMinor: undefined }, "replace"),
    });
  }
  if (query.minRating) {
    activeFilters.push({ id: "rating", label: `Rating ${query.minRating} and up`, onRemove: () => go({ minRating: undefined }, "replace") });
  }

  const filters = (
    <>
      <FilterGroup legend="Price per night">
        <PriceFilter
          min={query.minPriceMinor}
          max={query.maxPriceMinor}
          currency={currency}
          serverErrors={{ min: details.minPriceMinor, max: details.maxPriceMinor }}
          onApply={(min, max) => go({ minPriceMinor: min, maxPriceMinor: max }, "replace")}
        />
      </FilterGroup>
      <FilterGroup legend="Guest rating">
        <RadioGroup
          legend="Minimum guest rating"
          hideLegend
          options={RATINGS}
          value={query.minRating ?? ""}
          onChange={(value) => go({ minRating: value || undefined }, "replace")}
        />
      </FilterGroup>
    </>
  );

  const sortValue = `${query.sortBy ?? "NAME"}:${query.sortOrder ?? "ASC"}`;
  const sort = (
    <Select
      label="Sort by"
      className={styles.sort}
      options={SORTS}
      value={SORTS.some((s) => s.value === sortValue) ? sortValue : DEFAULT_SORT}
      onChange={(e) => {
        const [sortBy, sortOrder] = e.target.value.split(":");
        const isDefault = e.target.value === DEFAULT_SORT;
        go({ sortBy: isDefault ? undefined : sortBy, sortOrder: isDefault ? undefined : sortOrder }, "replace");
      }}
    />
  );

  // ---------- Results by state ----------

  const nights = nightsBetween(query.checkInDate, query.checkOutDate);
  const rooms = toInt(request?.rooms, 1);
  // The stay in words, so the results say what was searched (the form shows only mm/dd inputs).
  const place = initialCity && query.cityId?.toLowerCase() === initialCity.id ? initialCity.name : query.countryCode && !query.cityId ? regionNames.of(query.countryCode) : null;
  const guests = toInt(request?.guests, 2);
  const stay = nights > 0 && query.checkInDate && query.checkOutDate
    ? [place ? `in ${place}` : null, formatDateRange(query.checkInDate, query.checkOutDate), `${nights} ${nights === 1 ? "night" : "nights"}`, `${guests} ${guests === 1 ? "guest" : "guests"}`].filter(Boolean).join(" · ")
    : "";
  const detailHref = (id: string) => {
    const keep = new URLSearchParams();
    for (const name of ["checkInDate", "checkOutDate", "guests", "rooms"] as const) {
      const value = request?.[name];
      if (value) keep.set(name, value);
    }
    return `/hotels/${id}?${keep.toString()}`;
  };
  const focusDates = () => document.querySelector<HTMLInputElement>(`#${DATES_ID} input`)?.focus();

  let resultsLabel: string;
  let sheetLabel = "Done";
  let content: ReactNode;
  if (!searchable) {
    resultsLabel = "Search to see hotels";
    content = <p className={styles.prompt}>Choose a city or country and your dates to see hotels with free rooms.</p>;
  } else if (previous) {
    resultsLabel = "Updating results…";
    content = (
      <div aria-busy="true" className={styles.stale}>
        <ul className={styles.results}>
          {previous.data.items.map((hotel) => (
            <li key={hotel.id}>
              <HotelCard hotel={hotel} href={detailHref(hotel.id)} rooms={rooms} />
            </li>
          ))}
        </ul>
      </div>
    );
  } else if (!outcome) {
    resultsLabel = "Searching…";
    content =
      slow?.navigation !== navigation ? null : slow.level === 2 ? (
        <PlaneLoader message="Looking for hotels with free rooms…" />
      ) : (
        <ResultsSkeleton />
      );
  } else if (outcome.kind === "invalid") {
    resultsLabel = "Search not run";
    const others = Object.entries(details).filter(([field]) => !SHOWN_ON_FIELDS.has(field)).map(([, message]) => message);
    // Below 1024px the price fields are inside the closed Filters sheet, so say where the problem is.
    for (const field of ["minPriceMinor", "maxPriceMinor"]) if (details[field]) others.push(`Price filter: ${details[field]}`);
    content = (
      <Alert tone="danger" title="Check the search details" action={details.other ? <Button variant="secondary" onClick={clearFilters}>Clear filters</Button> : undefined}>
        {others.length ? (
          <ul className={styles.summaryList}>
            {others.map((message) => <li key={message}>{message}</li>)}
          </ul>
        ) : (
          "Fix the highlighted fields, then search again."
        )}
      </Alert>
    );
  } else if (outcome.kind === "error") {
    resultsLabel = "Search didn't finish";
    content = (
      <EmptyState
        scene={outcome.offline ? "offline" : "serverError"}
        title="We couldn't search hotels"
        description={outcome.offline ? "Check your connection, then try again." : "Something went wrong on our side. Please try again in a moment."}
        actions={<Button onClick={() => navigate(() => router.refresh())}>Try again</Button>}
      />
    );
  } else if (outcome.data.total === 0) {
    resultsLabel = "0 hotels";
    content = (
      <EmptyState
        scene="noResults"
        title="No hotels with free rooms"
        description="Nothing matches these dates and filters. Try other dates, fewer rooms or wider filters."
        actions={
          <>
            <Button onClick={focusDates}>Change dates</Button>
            {activeFilters.length ? <Button variant="ghost" onClick={clearFilters}>Clear filters</Button> : null}
          </>
        }
      />
    );
  } else {
    const { items, total } = outcome.data;
    const count = `${total} ${total === 1 ? "hotel" : "hotels"}`;
    resultsLabel = stay ? `${count} ${stay}` : count;
    sheetLabel = `Show ${count}`;
    content = (
      <>
        <ul className={styles.results}>
          {items.map((hotel) => (
            <li key={hotel.id}>
              <HotelCard hotel={hotel} href={detailHref(hotel.id)} rooms={rooms} />
            </li>
          ))}
        </ul>
        {total > PAGE_SIZE ? (
          <Pagination page={toInt(query.page, 1)} pageSize={PAGE_SIZE} total={total} onPageChange={(page) => go({ page: String(page) }, "push")} />
        ) : null}
      </>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title="Hotels"
        meta={trip ? <>For your itinerary “{trip.title}” · <Link href={`/trips/${trip.id}/edit`}>Back to itinerary</Link></> : undefined}
      />
      {/* Before any search: the form only, with no filters, chips or sort. The wrapper is always
          there, so the first search keeps the form (and focus on Search) mounted. */}
      <div className={searchable ? undefined : styles.formOnly}>
        <SearchLayout
          summary={
            <SearchForm
              query={query}
              initialCity={initialCity}
              serverErrors={{ location: details.cityId ?? details.countryCode, checkInDate: details.checkInDate, checkOutDate: details.checkOutDate }}
              onSearch={(search) => go(search, "push")}
            />
          }
          filters={searchable ? filters : undefined}
          resultsLabel={resultsLabel}
          activeFilters={searchable ? activeFilters : undefined}
          onClearFilters={searchable && activeFilters.length ? clearFilters : undefined}
          sort={searchable ? sort : undefined}
          showResultsLabel={sheetLabel}
        >
          {content}
        </SearchLayout>
      </div>
    </div>
  );
}

/**
 * Price per night in whole amounts of the results' currency, applied on blur or Enter and sent in
 * minor units. Rendered twice by SearchLayout (rail and phone sheet), so each copy keeps its own draft
 * and follows the URL when the URL changes (a chip removed, Clear all, Back).
 */
function PriceFilter({
  min,
  max,
  currency,
  serverErrors,
  onApply,
}: {
  min?: string;
  max?: string;
  currency?: string;
  serverErrors: { min?: string; max?: string };
  onApply: (min: string | undefined, max: string | undefined) => void;
}) {
  // Unknown until a search returns hotels; amounts are only converted once the real currency is known.
  const digits = currency ? fractionDigits(currency) : 0;
  const shown = (minor?: string) => (currency && isWhole(minor) ? String(fromMinor(Number(minor), digits)) : "");
  const [draft, setDraft] = useState({ min: shown(min), max: shown(max) });
  const [errors, setErrors] = useState<{ min?: string; max?: string }>({});
  // The currency itself, not its digits: "unknown" and JPY both have 0, and the box must fill when it arrives.
  const syncKey = `${min}|${max}|${currency}`;
  const [synced, setSynced] = useState(syncKey);
  // Follow the URL without remounting (a remount would drop focus while tabbing from Min to Max).
  if (synced !== syncKey) {
    setSynced(syncKey);
    setDraft({ min: shown(min), max: shown(max) });
    setErrors({});
  }

  const largest = fromMinor(MAX_AMOUNT_MINOR, digits);
  // Up to the currency's own decimals, so an amount from a link ("12.5") is valid as shown.
  const amount = digits > 0 ? new RegExp(`^\\d+(\\.\\d{1,${digits}})?$`) : /^\d+$/;
  const checkAmount = (value: string) =>
    !value ? undefined : !amount.test(value) ? "Enter an amount, like 1200" : Number(value) > largest ? "Enter a smaller amount" : undefined;

  function apply() {
    const lo = draft.min.trim();
    const hi = draft.max.trim();
    // Leaving a field without changing it applies nothing, and judges nothing the user didn't type.
    if (lo === shown(min) && hi === shown(max)) return setErrors({});
    const found = {
      min: checkAmount(lo),
      max: checkAmount(hi) ?? (lo && hi && Number(hi) < Number(lo) ? "Make the max at least the min" : undefined),
    };
    setErrors(found);
    if (found.min || found.max) return;
    const nextMin = lo ? String(toMinor(Number(lo), digits)) : undefined;
    const nextMax = hi ? String(toMinor(Number(hi), digits)) : undefined;
    if (nextMin !== min || nextMax !== max) onApply(nextMin, nextMax);
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    apply();
  };

  // Until results show the currency, the fields stay in place but disabled, so the rail doesn't jump.
  const waiting = !currency;
  return (
    <div className={styles.priceRow}>
      <TextField
        label="Min"
        hint={currency ?? "currency"}
        disabled={waiting}
        inputMode={digits > 0 ? "decimal" : "numeric"}
        autoComplete="off"
        required={false}
        value={draft.min}
        error={errors.min ?? serverErrors.min}
        onChange={(e) => setDraft((d) => ({ ...d, min: e.target.value }))}
        onBlur={apply}
        onKeyDown={onKeyDown}
      />
      <TextField
        label="Max"
        hint={currency ?? "currency"}
        disabled={waiting}
        inputMode={digits > 0 ? "decimal" : "numeric"}
        autoComplete="off"
        required={false}
        value={draft.max}
        error={errors.max ?? serverErrors.max}
        onChange={(e) => setDraft((d) => ({ ...d, max: e.target.value }))}
        onBlur={apply}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}

/** Loading (300ms–2s): result cards shaped like the real ones, announced once. */
function ResultsSkeleton() {
  return (
    <SkeletonGroup label="Searching hotels">
      <ul className={styles.results}>
        {[0, 1, 2].map((i) => (
          <li key={i}>
            <Card padding="none" className={styles.card}>
              <div className={styles.media}>
                <Skeleton width="100%" height="100%" />
              </div>
              <div className={styles.cardBody}>
                <Skeleton width="60%" height={24} />
                <SkeletonText lines={3} />
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </SkeletonGroup>
  );
}

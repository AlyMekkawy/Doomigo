"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { EmptyState, PlaneLoader } from "@/src/components/brand";
import { FilterGroup, PageHeader, Pagination, SearchLayout, type ActiveFilter } from "@/src/components/layouts";
import { Alert, Button, Card, RadioGroup, Select, Skeleton, SkeletonGroup, SkeletonText, TextField, type City } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { formatMoney } from "@/src/lib/format";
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

type SearchPage = { items: HotelResult[]; page: number; limit: number; total: number };
type Outcome =
  | { kind: "ready"; data: SearchPage }
  | { kind: "invalid"; details: Record<string, string> }
  | { kind: "error"; offline: boolean };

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

/** C-04 · Hotel search and results (A3): editable summary, filters, sort, results with every state. */
export function HotelSearch({ query, initialCity }: { query: HotelQuery; initialCity: City | null }) {
  const router = useRouter();
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{ key: string; outcome: Outcome } | null>(null);
  const [slow, setSlow] = useState<{ key: string; level: 1 | 2 } | null>(null);
  // The currency of the last results, for the price filter's hint and chips (prices all share it).
  const [knownCurrency, setKnownCurrency] = useState<string>();

  const searchable = isSearchable(query);
  const request = searchable ? apiQuery(query) : null;
  const requestString = request ? new URLSearchParams(request).toString() : null;
  const key = requestString ? `${requestString}#${reload}` : null;

  useEffect(() => {
    if (!key || !requestString) return;
    const params: Record<string, string> = Object.fromEntries(new URLSearchParams(requestString));
    let live = true;
    // 07-motion: nothing under 300ms, skeletons to 2s, then the plane loader with a sentence.
    const skeleton = setTimeout(() => live && setSlow({ key, level: 1 }), 300);
    const plane = setTimeout(() => live && setSlow({ key, level: 2 }), 2000);
    api<SearchPage>("/hotels/search", { query: params })
      .then((data) => {
        if (!live) return;
        const last = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
        // Past the last page (an old link): show the last page instead.
        if (data.items.length === 0 && data.total > 0) return router.replace(hotelsHref({ ...params, page: String(last) }));
        if (data.items[0]) setKnownCurrency(data.items[0].currency);
        setResult({ key, outcome: { kind: "ready", data } });
      })
      .catch((err: unknown) => {
        if (!live) return;
        if (err instanceof ApiError && err.code === "VALIDATION_FAILED") {
          setResult({ key, outcome: { kind: "invalid", details: fieldErrors(err) } });
        } else {
          setResult({ key, outcome: { kind: "error", offline: err instanceof ApiError && err.code === "NETWORK_ERROR" } });
        }
      });
    return () => {
      live = false;
      clearTimeout(skeleton);
      clearTimeout(plane);
    };
  }, [key, requestString, router]);

  const outcome = result && result.key === key ? result.outcome : null;
  const data = outcome?.kind === "ready" ? outcome.data : null;
  const details = outcome?.kind === "invalid" ? outcome.details : {};
  const currency = data?.items[0]?.currency ?? knownCurrency;
  const digits = fractionDigits(currency);

  /**
   * Changes the URL: a new search or page adds a history entry (push); filters and sort replace it.
   * Any change goes back to page 1 unless it sets the page. The same search again simply runs again.
   */
  function go(patch: HotelQuery, how: "push" | "replace") {
    const href = hotelsHref({ ...query, ...patch, page: patch.page });
    if (href === hotelsHref(query)) return setReload((n) => n + 1);
    if (how === "push") router.push(href);
    else router.replace(href, { scroll: false });
  }

  const clearFilters = () => go({ minPriceMinor: undefined, maxPriceMinor: undefined, minRating: undefined }, "replace");

  // ---------- Filters, chips and sort ----------

  const money = (minor: string) => (currency && isWhole(minor) ? formatMoney(Number(minor), currency) : isWhole(minor) ? String(fromMinor(Number(minor), digits)) : minor);
  const activeFilters: ActiveFilter[] = [];
  if (query.minPriceMinor || query.maxPriceMinor) {
    const { minPriceMinor: min, maxPriceMinor: max } = query;
    activeFilters.push({
      id: "price",
      label: min && max ? `${money(min)}–${money(max)} per night` : min ? `From ${money(min)} per night` : `Up to ${money(max!)} per night`,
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
  } else if (!outcome) {
    resultsLabel = "Searching…";
    content =
      slow?.key !== key ? null : slow.level === 2 ? (
        <PlaneLoader message="Looking for hotels with free rooms…" />
      ) : (
        <ResultsSkeleton />
      );
  } else if (outcome.kind === "invalid") {
    resultsLabel = "Check the search details";
    const others = Object.entries(outcome.details).filter(([field]) => !SHOWN_ON_FIELDS.has(field)).map(([, message]) => message);
    content = (
      <Alert tone="danger" title="Check the search details">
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
        actions={<Button onClick={() => setReload((n) => n + 1)}>Try again</Button>}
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
    resultsLabel = `${total} ${total === 1 ? "hotel" : "hotels"}`;
    sheetLabel = `Show ${resultsLabel}`;
    content = (
      <>
        <ul className={styles.results}>
          {items.map((hotel) => (
            <li key={hotel.id}>
              <HotelCard hotel={hotel} href={detailHref(hotel.id)} nights={nights} />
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
      <PageHeader title="Hotels" />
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
  const digits = fractionDigits(currency);
  const shown = (minor?: string) => (isWhole(minor) ? String(fromMinor(Number(minor), digits)) : minor ?? "");
  const [draft, setDraft] = useState({ min: shown(min), max: shown(max) });
  const [errors, setErrors] = useState<{ min?: string; max?: string }>({});
  const [synced, setSynced] = useState(`${min}|${max}|${digits}`);
  // Follow the URL without remounting (a remount would drop focus while tabbing from Min to Max).
  if (synced !== `${min}|${max}|${digits}`) {
    setSynced(`${min}|${max}|${digits}`);
    setDraft({ min: shown(min), max: shown(max) });
    setErrors({});
  }

  const largest = fromMinor(MAX_AMOUNT_MINOR, digits);
  const checkAmount = (value: string) =>
    !value ? undefined : !/^\d+$/.test(value) ? "Enter a whole amount, like 1200" : Number(value) > largest ? "Enter a smaller amount" : undefined;

  function apply() {
    const lo = draft.min.trim();
    const hi = draft.max.trim();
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

  return (
    <div className={styles.priceRow}>
      <TextField
        label="Min"
        hint={currency}
        inputMode="numeric"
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
        hint={currency}
        inputMode="numeric"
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

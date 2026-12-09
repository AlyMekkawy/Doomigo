"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { EmptyState, PlaneLoader } from "@/src/components/brand";
import { PageHeader, Pagination, SearchLayout, type ActiveFilter } from "@/src/components/layouts";
import { Alert, Button, ButtonLink, type City } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { Filters, type FilterErrors } from "./Filters";
import { ItineraryCard, ResultsSkeleton, type ItineraryResult } from "./ItineraryCard";
import { SearchForm } from "./SearchForm";
import { apiQuery, daysRangeLabel, hasFilters, itinerariesHref, PAGE_SIZE, parseQuery, type ItineraryQuery } from "./itinerary-query";
import styles from "./itineraries.module.css";

/** One row of GET /api/countries. */
export type Country = { code: string; name: string };

type SearchPage = { items: ItineraryResult[]; page: number; limit: number; total: number };
type Outcome =
  | { kind: "ready"; data: SearchPage }
  | { kind: "invalid"; details: Record<string, string> }
  | { kind: "error"; offline: boolean };

/**
 * What to do when the API rejects a value (01-brand-voice: say what to do). The URL is normalized
 * before it is sent, so these only show if the client and the API ever disagree.
 */
const FIELD_MESSAGES: Record<string, string> = {
  q: "Use 100 characters or fewer",
  minDays: "Choose a length from 1 to 60 days",
  maxDays: "Choose a length from the “At least” value up to 60 days",
  countryId: "Choose a country from the list",
  cityId: "Choose a city from the list",
};

/** The URL's city for the City field: the server's match, or the id itself, so the field is never empty. */
function urlCity(cityId: string | undefined, found: City | null): City | null {
  if (!cityId) return null;
  if (found && found.id === cityId && found.name.trim()) return found;
  return { id: cityId, name: cityId, countryCode: "" };
}

/** Country names from the reference list; a code the list lacks shows the browser's name for it. */
export function makeCountryName(countries: Country[] | null) {
  const names = new Map(countries?.map((c) => [c.code, c.name]));
  let regions: Intl.DisplayNames | null = null;
  try {
    regions = new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    regions = null;
  }
  // of() throws a RangeError on anything that isn't a region code. Node and browsers ship the same
  // English names, so chips rendered on the server match the browser.
  return (code: string) => names.get(code) ?? (/^[A-Z]{2}$/.test(code) ? regions?.of(code) : undefined) ?? code;
}

export type ItinerarySearchProps = {
  query: ItineraryQuery;
  countries: Country[] | null;
  /** The URL's city, looked up by the server page (null: no city, or the lookup failed). */
  city: City | null;
  /** The canonical URL when the one that arrived had values the page dropped or corrected. */
  rewriteTo: string | null;
};

/** C-06 · Public itineraries (A3): keyword, filters, results with every state, and pagination. */
export function ItinerarySearch({ query, countries, city, rewriteTo }: ItinerarySearchProps) {
  const router = useRouter();
  const regionRef = useRef<HTMLDivElement>(null);
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{ key: string; outcome: Outcome } | null>(null);
  const [slow, setSlow] = useState<{ key: string; level: 1 | 2 } | null>(null);

  // ---------- The City field ----------
  // Combobox keeps its typed text when its value is cleared from outside. So when the URL's city
  // changes for another reason (a new country, a chip, Clear all, Back), the field remounts empty.
  // Picking or typing in the field never remounts it, so focus stays in it.
  const [picked, setPicked] = useState<City | null>(() => urlCity(query.cityId, city));
  const [cityKey, setCityKey] = useState(0);
  const cityUrl = `${query.cityId ?? ""}|${city?.id ?? ""}`;
  const [syncedCity, setSyncedCity] = useState(cityUrl);
  if (syncedCity !== cityUrl) {
    setSyncedCity(cityUrl);
    if (picked?.id !== query.cityId) setCityKey((n) => n + 1);
    setPicked(picked && picked.id === query.cityId ? picked : urlCity(query.cityId, city));
  }

  // The URL had values the page dropped or corrected: show the search actually running.
  useEffect(() => {
    if (rewriteTo) router.replace(rewriteTo, { scroll: false });
  }, [rewriteTo, router]);

  // ---------- Results ----------
  const requestString = new URLSearchParams(apiQuery(query)).toString();
  const key = `${requestString}#${reload}`;

  useEffect(() => {
    const params = Object.fromEntries(new URLSearchParams(requestString));
    let live = true;
    // 07-motion: nothing under 300ms, skeletons to 2s, then the plane loader with a sentence.
    const skeleton = setTimeout(() => live && setSlow({ key, level: 1 }), 300);
    const plane = setTimeout(() => live && setSlow({ key, level: 2 }), 2000);
    api<SearchPage>("/itineraries/public/search", { query: params })
      .then((data) => {
        if (!live) return;
        const last = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
        const page = Number(params.page);
        // An empty page with results elsewhere (an old link, or itineraries made private since): past the
        // end goes to the last page, otherwise to page 1. Page 1 never redirects, so this can't loop.
        if (data.items.length === 0 && data.total > 0 && page > 1) {
          return router.replace(itinerariesHref({ ...parseQuery(params), page: page > last ? last : 1 }), { scroll: false });
        }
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
  const details = outcome?.kind === "invalid" ? outcome.details : {};
  const fieldError = (field: string) => (details[field] ? FIELD_MESSAGES[field] : undefined);
  const filterErrors: FilterErrors = {
    minDays: fieldError("minDays"),
    maxDays: fieldError("maxDays"),
    countryId: fieldError("countryId"),
    cityId: fieldError("cityId"),
  };
  const countryName = makeCountryName(countries);

  /**
   * Changes the URL. A new keyword search or page adds a history entry (push); filters replace it.
   * Any change goes back to page 1 unless it sets the page. The same search again simply runs again.
   */
  function go(patch: Partial<ItineraryQuery>, how: "push" | "replace") {
    const href = itinerariesHref({ ...query, ...patch, page: patch.page ?? 1 });
    if (href === itinerariesHref(query)) return setReload((n) => n + 1);
    if (how === "push") router.push(href);
    else router.replace(href, { scroll: false });
  }

  const clearFilters = () => go({ minDays: undefined, maxDays: undefined, countryId: undefined, cityId: undefined }, "replace");

  function changeCity(next: City | null) {
    setPicked(next);
    if (next) go({ cityId: next.id }, "replace");
    else if (query.cityId) go({ cityId: undefined }, "replace"); // typing in the field clears its city
  }

  function changePage(page: number) {
    go({ page }, "push");
    regionRef.current?.focus({ preventScroll: true }); // keyboard users land on the new results
  }

  // ---------- Filters and chips ----------

  const activeFilters: ActiveFilter[] = [];
  if (query.countryId) {
    // Per the page's rule, changing the country (including removing it) clears the city.
    activeFilters.push({ id: "country", label: countryName(query.countryId), onRemove: () => go({ countryId: undefined, cityId: undefined }, "replace") });
  }
  if (query.cityId) {
    const shown = picked?.id === query.cityId ? picked : urlCity(query.cityId, city);
    // urlCity's stand-in (no country) is a city the page couldn't look up: name the filter, not just the id.
    const label = shown?.countryCode ? shown.name : `City: ${query.cityId}`;
    activeFilters.push({ id: "city", label, onRemove: () => go({ cityId: undefined }, "replace") });
  }
  const days = daysRangeLabel(query.minDays, query.maxDays);
  if (days) activeFilters.push({ id: "days", label: days, onRemove: () => go({ minDays: undefined, maxDays: undefined }, "replace") });

  const filters = (
    <Filters
      query={query}
      city={picked}
      cityKey={cityKey}
      errors={filterErrors}
      onCountry={(countryId) => go({ countryId, cityId: undefined }, "replace")}
      onCity={changeCity}
      onDays={(range) => go(range, "replace")}
    />
  );

  // ---------- Results by state ----------

  let resultsLabel: string;
  let sheetLabel = "Done";
  let content: ReactNode;
  if (!outcome) {
    resultsLabel = "Searching…";
    content =
      slow?.key !== key ? null : slow.level === 2 ? (
        <div className={styles.loading}>
          <div className={styles.loadingSpacer}><ResultsSkeleton /></div>
          <PlaneLoader message="Looking for itineraries…" />
        </div>
      ) : (
        <ResultsSkeleton />
      );
  } else if (outcome.kind === "invalid") {
    resultsLabel = "Check the search";
    const others = Object.entries(outcome.details).filter(([field]) => !(field in FIELD_MESSAGES)).map(([, message]) => message);
    const highlighted = Object.keys(outcome.details).some((field) => field in FIELD_MESSAGES);
    content = (
      <Alert
        tone="danger"
        title="Check the search"
        // Nothing named a field, so there's nothing to fix in place: offer a way out.
        action={others.length || highlighted ? undefined : <Button onClick={() => go({ q: undefined, minDays: undefined, maxDays: undefined, countryId: undefined, cityId: undefined }, "push")}>Start over</Button>}
      >
        {others.length ? (
          <ul className={styles.alertList}>
            {others.map((message) => <li key={message}>{message}</li>)}
          </ul>
        ) : highlighted ? (
          "Fix the highlighted fields, then try again."
        ) : (
          "Something in this search wasn't accepted. Start over with no keyword or filters."
        )}
      </Alert>
    );
  } else if (outcome.kind === "error") {
    resultsLabel = "Search didn't finish";
    // A secondary Try again: the page's one orange button is Search (ErrorState's retry is always primary).
    content = (
      <EmptyState
        scene={outcome.offline ? "offline" : "serverError"}
        title="We couldn't load itineraries"
        description={outcome.offline ? "Check your connection, then try again." : "Something went wrong on our side. Please try again in a moment."}
        actions={<Button onClick={() => setReload((n) => n + 1)}>Try again</Button>}
      />
    );
  } else if (outcome.data.items.length === 0) {
    resultsLabel = "0 itineraries";
    const filtered = hasFilters(query);
    content =
      filtered || query.q ? (
        <EmptyState
          scene="noResults"
          title="No itineraries match"
          description={filtered ? "Try another keyword or wider filters." : "Try another keyword, such as a country or a city."}
          actions={
            filtered ? (
              <Button onClick={clearFilters}>Clear filters</Button>
            ) : (
              <Button onClick={() => go({ q: undefined }, "push")}>Clear search</Button>
            )
          }
        />
      ) : (
        <EmptyState
          scene="noTrips"
          title="No shared itineraries yet"
          description="When travelers make their trips public, they show here."
          actions={<ButtonLink href="/trips">Plan a trip</ButtonLink>}
        />
      );
  } else {
    const { items, total } = outcome.data;
    resultsLabel = `${total} ${total === 1 ? "itinerary" : "itineraries"}`;
    sheetLabel = `Show ${resultsLabel}`;
    content = (
      <>
        <ul className={styles.results}>
          {items.map((itinerary) => (
            <li key={itinerary.id}>
              <ItineraryCard itinerary={itinerary} countryName={countryName} />
            </li>
          ))}
        </ul>
        {total > PAGE_SIZE ? <Pagination page={query.page} pageSize={PAGE_SIZE} total={total} onPageChange={changePage} /> : null}
      </>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader title="Itineraries" meta="Day-by-day trips other travelers have shared." />
      <SearchLayout
        summary={<SearchForm q={query.q} error={fieldError("q")} onSearch={(q) => go({ q }, "push")} />}
        filters={filters}
        resultsLabel={resultsLabel}
        activeFilters={activeFilters}
        onClearFilters={activeFilters.length ? clearFilters : undefined}
        showResultsLabel={sheetLabel}
      >
        {/* Takes focus after a page change, so it's named: a screen reader hears where it landed. */}
        <div ref={regionRef} tabIndex={-1} role="group" aria-label={`Results, page ${query.page}`} aria-busy={!outcome} className={styles.region}>
          {content}
        </div>
      </SearchLayout>
    </div>
  );
}

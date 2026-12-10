"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { EmptyState } from "@/src/components/brand";
import { CollectionGrid, CollectionLayout, ErrorState, LoadingState, NoAccess, PageHeader, Pagination } from "@/src/components/layouts";
import { Button, ButtonLink, SegmentedControl, useToast } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { favouriteName, SavedCard, type Favourite } from "./SavedCard";
import styles from "./SavedList.module.css";

export type Filter = "all" | "hotel" | "itinerary";
type Page = { items: Favourite[]; page: number; limit: number; total: number };
/** What one fetch returned; `view` says which filter and page it answers. */
type Result = { view: string } & ({ data: Page; error?: never } | { error: ApiError; data?: never });
/** What the server page loaded (page.tsx): the page of saved items, or the error as plain data. */
export type SavedInitial = { data: Page } | { error: { status: number; code: string; message: string } };

const toResult = (initial: SavedInitial, view: string): Result =>
  "data" in initial ? { view, data: initial.data } : { view, error: new ApiError(initial.error.status, initial.error.code, initial.error.message) };

const API_TYPE = { all: undefined, hotel: "HOTEL", itinerary: "ITINERARY" } as const;
const FILTERS = [
  { value: "all" as const, label: "All" },
  { value: "hotel" as const, label: "Hotels" },
  { value: "itinerary" as const, label: "Itineraries" },
];

function pageHref(page: number, filter: Filter): string {
  const query = new URLSearchParams();
  if (filter !== "all") query.set("type", filter);
  if (page > 1) query.set("page", String(page));
  const qs = query.toString();
  return qs ? `/favourites?${qs}` : "/favourites";
}

const keyOf = (f: Favourite) => `${f.targetType}:${f.targetId}`;

/** Only a dropped connection or a server fault can succeed on a second try. */
const canRetry = (err: ApiError) => err.status === 0 || err.status >= 500;

/**
 * C-15 · Saved hotels and itineraries (BON-02). The filter and page live in the URL.
 * Dynamic SSR + Client Components (docs/RENDERING.md), not ISR: the URL is the same for every traveler
 * but the list is each one's own. The server loads each view; removing and undoing refetch here.
 */
export function SavedList({ page, filter, initial, countries }: { page: number; filter: Filter; initial: SavedInitial; countries: [string, string][] }) {
  const router = useRouter();
  const { toast } = useToast();
  const view = pageHref(page, filter);
  const [result, setResult] = useState<Result | null>(() => toResult(initial, view));
  // A filter or page change re-renders the server page: take its answer.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setResult(toResult(initial, view));
  }
  const [version, setVersion] = useState(0);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const countryNames = useMemo<ReadonlyMap<string, string>>(() => new Map(countries), [countries]);
  const inFlight = useRef(new Set<string>());
  const contentRef = useRef<HTMLDivElement>(null);
  /** Grid index of the card whose removal the server just confirmed; focus moves to the card now in its place. */
  const focusAfter = useRef<number | null>(null);
  // The segment moves on tap, before the server answers (07-motion: "did that work?").
  const [shownFilter, setShownFilter] = useOptimistic(filter);
  const [navigating, startTransition] = useTransition();

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  // The server loaded this view; this runs after a remove, an undo or "Try again".
  useEffect(() => {
    if (version === 0) return;
    let live = true; // a newer filter, page or reload makes this answer stale
    api<Page>("/favourites", { query: { page, type: API_TYPE[filter] } })
      .then((data) => {
        if (!live) return;
        const lastPage = Math.max(1, Math.ceil(data.total / data.limit));
        // E.g. the last entry on the last page was just removed.
        if (page > lastPage) return router.replace(pageHref(lastPage, filter));
        setResult({ view, data });
      })
      .catch((err: unknown) => {
        if (!live) return;
        const error = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
        // api() already redirects an expired session; this is a cookie that no longer counts at all.
        if (error.code === "UNAUTHENTICATED") return router.replace(`/sign-in?next=${encodeURIComponent(view)}`);
        if (error.code !== "SESSION_EXPIRED") setResult({ view, error });
      });
    return () => {
      live = false;
    };
  }, [page, filter, view, version, router]);

  // The pressed Remove button goes away with its card: focus the card now in its place, else the one
  // before it, else the first control left (e.g. the empty state's action).
  useEffect(() => {
    const index = focusAfter.current;
    if (index === null) return;
    focusAfter.current = null;
    const content = contentRef.current;
    if (!content || document.activeElement !== document.body) return;
    const cards = content.querySelectorAll<HTMLElement>(":scope ul > li");
    const card = cards[index] ?? cards[index - 1];
    (card?.querySelector<HTMLElement>("a, button") ?? content.querySelector<HTMLElement>("a, button") ?? content).focus();
  }, [result]);

  async function restore(favourite: Favourite) {
    const name = favouriteName(favourite);
    try {
      await api("/favourites", { body: { targetType: favourite.targetType, targetId: favourite.targetId } });
      reload();
      // C-15: Undo saves it again, so the API dates it now and it sorts first (newest first).
      toast({
        tone: "success",
        title: `Saved ${name} again`,
        description: "It's now at the top of your saved list.",
        action: page > 1 ? { label: "Show", onAction: () => router.push(pageHref(1, filter)) } : undefined,
      });
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      toast({
        tone: "danger",
        title: `We couldn't restore ${name}`,
        description: err.code === "NOT_FOUND" ? "It's no longer available, so it can't be saved again." : err.message,
        action: canRetry(err) ? { label: "Retry", onAction: () => void restore(favourite) } : undefined,
      });
    }
  }

  async function remove(favourite: Favourite, index: number) {
    const key = keyOf(favourite);
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    setRemoving(new Set(inFlight.current));
    const name = favouriteName(favourite);
    try {
      await api(`/favourites/${favourite.targetType}/${encodeURIComponent(favourite.targetId)}`, { method: "DELETE" });
      focusAfter.current = index;
      // The server has confirmed it: drop the card, then fetch the list again to fill the page.
      setResult((r) =>
        r?.data && r.data.items.some((f) => keyOf(f) === key)
          ? { view: r.view, data: { ...r.data, items: r.data.items.filter((f) => keyOf(f) !== key), total: r.data.total - 1 } }
          : r,
      );
      reload();
      toast({
        tone: "success",
        title: favourite.item ? `Removed ${name}` : "Removed from saved",
        // An unavailable entry can't be saved again (the API answers 404), so it gets no Undo.
        action: favourite.item ? { label: "Undo", onAction: () => void restore(favourite) } : undefined,
      });
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      toast({
        tone: "danger",
        title: `We couldn't remove ${name}`,
        description: err.message,
        action: canRetry(err) ? { label: "Retry", onAction: () => void remove(favourite, index) } : undefined,
      });
    } finally {
      inFlight.current.delete(key);
      setRemoving(new Set(inFlight.current));
    }
  }

  const current = result?.view === view ? result : null;
  // While the next filter or page loads, keep the last grid on screen, marked busy, so the pager and
  // the focused control stay put instead of the whole grid becoming a spinner.
  const shown = current ?? (result?.data ? result : null);
  const busy = navigating || (!current && !!shown);

  if (current?.error?.status === 403) {
    return <NoAccess title="Saved is for traveler accounts" description="Only travelers can save hotels and itineraries." />;
  }

  const go = (href: string, replace = false) =>
    startTransition(() => (replace ? router.replace(href, { scroll: false }) : router.push(href)));

  function content() {
    if (!shown) return <LoadingState label="Loading your saved list" />;
    if (shown.error) {
      const offline = shown.error.code === "NETWORK_ERROR";
      return (
        <ErrorState
          scene={offline ? "offline" : "serverError"}
          title="We couldn't load your saved list"
          description={offline ? shown.error.message : undefined}
          onRetry={() => {
            setResult(null);
            reload();
          }}
        />
      );
    }
    const { items, total } = shown.data;
    // This page was just emptied but there are more: wait for the refetch.
    if (items.length === 0 && total > 0) return <LoadingState label="Loading your saved list" />;
    if (items.length === 0 && filter !== "all") {
      return (
        <EmptyState
          scene="wishlist"
          title={filter === "hotel" ? "No saved hotels" : "No saved itineraries"}
          description="Anything else you saved is still in your full list."
          actions={<Button onClick={() => go(pageHref(1, "all"), true)}>Show all</Button>}
        />
      );
    }
    if (items.length === 0) {
      return (
        <EmptyState
          scene="wishlist"
          title="Nothing saved yet"
          description="Hotels and itineraries you save will show up here."
          actions={
            <>
              <ButtonLink href="/hotels" variant="primary">Browse hotels</ButtonLink>
              <ButtonLink href="/itineraries" variant="ghost">Browse itineraries</ButtonLink>
            </>
          }
        />
      );
    }
    return (
      <CollectionGrid>
        {items.map((favourite, index) => (
          <li key={keyOf(favourite)}>
            <SavedCard
              favourite={favourite}
              countryNames={countryNames}
              removing={removing.has(keyOf(favourite))}
              onRemove={() => void remove(favourite, index)}
            />
          </li>
        ))}
      </CollectionGrid>
    );
  }

  return (
    <div className={styles.page}>
      <CollectionLayout
        header={
          <PageHeader
            title="Saved"
            meta="Hotels and itineraries you've saved, newest first."
            views={
              <SegmentedControl<Filter>
                legend="Show"
                options={FILTERS}
                value={shownFilter}
                // replace: arrowing through the segments shouldn't add one history entry per option.
                onChange={(next) =>
                  startTransition(() => {
                    setShownFilter(next);
                    router.replace(pageHref(1, next), { scroll: false });
                  })
                }
                className={styles.filter}
              />
            }
          />
        }
        footer={
          shown?.data && shown.data.total > shown.data.limit ? (
            <Pagination
              page={shown.data.page}
              pageSize={shown.data.limit}
              total={shown.data.total}
              onPageChange={(next) => go(pageHref(next, filter))}
            />
          ) : undefined
        }
      >
        <div ref={contentRef} tabIndex={-1} className={styles.content} aria-busy={busy || undefined}>
          {content()}
        </div>
      </CollectionLayout>
    </div>
  );
}

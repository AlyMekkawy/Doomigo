"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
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

/** C-15 · Saved hotels and itineraries (BON-02). The filter and page live in the URL. */
export function SavedList({ page, filter }: { page: number; filter: Filter }) {
  const router = useRouter();
  const { toast } = useToast();
  const view = pageHref(page, filter);
  const [result, setResult] = useState<Result | null>(null);
  const [version, setVersion] = useState(0);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [countryNames, setCountryNames] = useState<ReadonlyMap<string, string>>(new Map());
  const inFlight = useRef(new Set<string>());
  const contentRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    api<{ code: string; name: string }[]>("/countries")
      .then((list) => setCountryNames(new Map(list.map((c) => [c.code, c.name]))))
      .catch(() => undefined); // the cards just leave the country line out
  }, []);

  useEffect(() => {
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

  // The pressed Remove button goes away with its card; keep keyboard focus in the list.
  useEffect(() => {
    if (restoreFocus.current && document.activeElement === document.body) {
      restoreFocus.current = false;
      contentRef.current?.focus({ preventScroll: true });
    }
  }, [result]);

  async function restore(favourite: Favourite) {
    const name = favouriteName(favourite);
    try {
      await api("/favourites", { body: { targetType: favourite.targetType, targetId: favourite.targetId } });
      reload();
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

  async function remove(favourite: Favourite) {
    const key = keyOf(favourite);
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    setRemoving(new Set(inFlight.current));
    restoreFocus.current = true;
    const name = favouriteName(favourite);
    try {
      await api(`/favourites/${favourite.targetType}/${encodeURIComponent(favourite.targetId)}`, { method: "DELETE" });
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
      restoreFocus.current = false;
      if (!(err instanceof ApiError)) throw err;
      toast({
        tone: "danger",
        title: `We couldn't remove ${name}`,
        description: err.message,
        action: canRetry(err) ? { label: "Retry", onAction: () => void remove(favourite) } : undefined,
      });
    } finally {
      inFlight.current.delete(key);
      setRemoving(new Set(inFlight.current));
    }
  }

  const current = result?.view === view ? result : null;

  if (current?.error?.status === 403) {
    return <NoAccess title="Saved is for traveler accounts" description="Only travelers can save hotels and itineraries." />;
  }

  function content() {
    if (!current) return <LoadingState label="Loading your saved list" />;
    if (current.error) {
      const offline = current.error.code === "NETWORK_ERROR";
      return (
        <ErrorState
          scene={offline ? "offline" : "serverError"}
          title="We couldn't load your saved list"
          description={offline ? current.error.message : undefined}
          onRetry={() => {
            setResult(null);
            reload();
          }}
        />
      );
    }
    const { items, total } = current.data;
    // This page was just emptied but there are more: wait for the refetch.
    if (items.length === 0 && total > 0) return <LoadingState label="Loading your saved list" />;
    if (items.length === 0 && filter !== "all") {
      return (
        <EmptyState
          scene="wishlist"
          title={filter === "hotel" ? "No saved hotels" : "No saved itineraries"}
          description="Anything else you saved is still in your full list."
          actions={<Button onClick={() => router.push(pageHref(1, "all"), { scroll: false })}>Show all</Button>}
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
        {items.map((favourite) => (
          <li key={keyOf(favourite)}>
            <SavedCard
              favourite={favourite}
              countryNames={countryNames}
              removing={removing.has(keyOf(favourite))}
              onRemove={() => void remove(favourite)}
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
                value={filter}
                onChange={(next) => router.push(pageHref(1, next), { scroll: false })}
                className={styles.filter}
              />
            }
          />
        }
        footer={
          current?.data && current.data.total > current.data.limit ? (
            <Pagination
              page={current.data.page}
              pageSize={current.data.limit}
              total={current.data.total}
              onPageChange={(next) => router.push(pageHref(next, filter))}
            />
          ) : undefined
        }
      >
        <div ref={contentRef} tabIndex={-1} className={styles.content}>
          {content()}
        </div>
      </CollectionLayout>
    </div>
  );
}

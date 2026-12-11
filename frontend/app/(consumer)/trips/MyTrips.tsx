"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { EmptyState, PlaneLoader } from "@/src/components/brand";
import { CollectionGrid, CollectionLayout, ErrorState, NoAccess, PageHeader, Pagination } from "@/src/components/layouts";
import { Button, ButtonLink, Card, ConfirmDialog, Icon, IconButton, MenuList, Popover, Skeleton, SkeletonGroup, SkeletonText, useToast } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatDateRange } from "@/src/lib/format";
import { goToSignIn, NewTripDialog, signedOut, type Country } from "./NewTripDialog";
import { lastDay, timing } from "./timing";
import styles from "./trips.module.css";

/** GEN-05: lists show 10 per page. */
const PAGE_SIZE = 10;
/** The page's one primary action: in the header, or in the empty state when there are no trips. */
const NEW_TRIP_ID = "new-trip";
/** The delete confirmation's safe option (focused first). */
const CANCEL_LABEL = "Cancel";

/** One item of GET /api/itineraries (ITN-03). */
type TripSummary = {
  id: string;
  title: string;
  countryIds: string[];
  startDate: string;
  dayCount: number;
  visibility: "PRIVATE" | "PUBLIC";
  updatedAt: string;
};
type TripsPage = { items: TripSummary[]; page: number; limit: number; total: number };

type Outcome = { kind: "ready"; data: TripsPage } | { kind: "error"; offline: boolean } | { kind: "forbidden" };

/** Visibility isn't a backend status in src/lib/status.ts: icon plus word, never colour alone. */
const VISIBILITY = {
  PUBLIC: { label: "Public", icon: "eye" },
  PRIVATE: { label: "Private", icon: "lock" },
} as const;

/** Today as YYYY-MM-DD in the viewer's calendar, like the New itinerary date field. */
const today = () => new Date().toLocaleDateString("en-CA");

const dayLabel = (n: number) => (n === 0 ? "No days yet" : n === 1 ? "1 day" : `${n} days`);

/** Country names while /countries loads, or if it fails: the browser's own, so cards never show bare codes. */
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

/** C-11 · My itineraries (ITN-01, ITN-03): the signed-in user's itineraries, most recently updated first. */
export function MyTrips({ page }: { page: number }) {
  const router = useRouter();
  const { toast } = useToast();
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{ page: number; reload: number; outcome: Outcome } | null>(null);
  const [slow, setSlow] = useState<{ key: string; long: boolean } | null>(null);
  const [countries, setCountries] = useState<Country[] | null>(null);
  const [countriesFailed, setCountriesFailed] = useState(false);
  const [countriesReload, setCountriesReload] = useState(0);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<{ trip: TripSummary; open: boolean } | null>(null);
  const [deleteError, setDeleteError] = useState<string>();
  const focusNewTrip = useRef(false);
  const confirmRef = useRef<HTMLDivElement>(null);

  const key = `${page}:${reload}`;

  useEffect(() => {
    let live = true;
    // 07-motion: nothing for 300ms, so quick loads don't flash; skeletons until 2s; then a loader that says what's happening.
    const timers = [setTimeout(() => live && setSlow({ key, long: false }), 300), setTimeout(() => live && setSlow({ key, long: true }), 2000)];
    api<TripsPage>("/itineraries", { query: { page, limit: PAGE_SIZE } })
      .then((data) => {
        if (!live) return;
        const last = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
        // Past the last page (an old link, or its last trip was just deleted): show the last page instead.
        if (data.items.length === 0 && page > last) return router.replace(last > 1 ? `/trips?page=${last}` : "/trips");
        setResult({ page, reload, outcome: { kind: "ready", data } });
      })
      .catch((err: unknown) => {
        if (!live) return;
        // Signed out: stay on the loading state while the browser goes to sign in, instead of flashing an error.
        if (signedOut(err)) return goToSignIn(err);
        if (err instanceof ApiError && err.status === 403) return setResult({ page, reload, outcome: { kind: "forbidden" } });
        setResult({ page, reload, outcome: { kind: "error", offline: err instanceof ApiError && err.code === "NETWORK_ERROR" } });
      });
    return () => {
      live = false;
      timers.forEach(clearTimeout);
    };
  }, [key, page, reload, router]);

  // One /countries request feeds both the country names on the cards and the New itinerary dialog.
  useEffect(() => {
    let live = true;
    api<Country[]>("/countries")
      .then((list) => live && setCountries(list))
      .catch(() => live && setCountriesFailed(true));
    return () => {
      live = false;
    };
  }, [countriesReload]);

  // A page refreshing in place (after a delete) keeps its cards on screen; a new page or a retry shows the loading state.
  const current = result && result.page === page ? result : null;
  const outcome = current && (current.reload === reload || current.outcome.kind === "ready") ? current.outcome : null;
  const data = outcome?.kind === "ready" ? outcome.data : null;
  // The last list loaded, even for another page: the header and pagination stay put while the next page
  // loads, so the focused Next/Previous button isn't removed under the keyboard.
  const known = result?.outcome.kind === "ready" ? result.outcome.data : null;
  const countryName = useMemo(() => new Map((countries ?? []).map((c) => [c.code, c.name])), [countries]);

  // 09-components: in a confirmation, Cancel gets focus first. ConfirmDialog asks for that with autoFocus,
  // but its <dialog> is mounted while closed, so when it opens the browser focuses the first control
  // instead: the type-to-confirm box. Once it is open, move focus to Cancel. (Shared fix to raise with the team.)
  const deleteOpen = deleting?.open ?? false;
  useEffect(() => {
    if (!deleteOpen) return;
    const cancel = Array.from(confirmRef.current?.querySelectorAll("button") ?? []).find((b) => b.textContent?.trim() === CANCEL_LABEL);
    cancel?.focus();
  }, [deleteOpen]);

  // After a delete, the deleted card's button had focus: move it to "New itinerary" once the list has refreshed.
  // Any answer ends the wait, so a failed reload doesn't leave the jump armed for later.
  useEffect(() => {
    if (!focusNewTrip.current || !outcome) return;
    focusNewTrip.current = false;
    if (data) document.getElementById(NEW_TRIP_ID)?.focus();
  }, [outcome, data]);

  async function confirmDelete() {
    if (!deleting) return;
    const { trip } = deleting;
    try {
      await api(`/itineraries/${trip.id}`, { method: "DELETE" });
      toast({ title: `Deleted “${trip.title}”`, tone: "success" });
    } catch (err) {
      if (signedOut(err)) return goToSignIn(err);
      if (!(err instanceof ApiError && err.status === 404)) {
        // ConfirmDialog doesn't catch a failed onConfirm: show the error inside it and keep it open.
        setDeleteError(err instanceof ApiError ? err.message : "We couldn't delete the itinerary. Please try again.");
        return;
      }
      toast({ title: "That itinerary was already deleted", tone: "info" });
    }
    setDeleting({ trip, open: false });
    setDeleteError(undefined);
    // Take the card away now; the reload below then fills the page back up.
    setResult((r) =>
      r?.outcome.kind === "ready"
        ? { ...r, outcome: { kind: "ready", data: { ...r.outcome.data, items: r.outcome.data.items.filter((t) => t.id !== trip.id), total: r.outcome.data.total - 1 } } }
        : r,
    );
    focusNewTrip.current = true;
    setReload((n) => n + 1);
  }

  // ITN-01: a new trip opens straight in the planner, where its days are planned.
  function created(id: string, title: string, stillPrivate: boolean) {
    setCreating(false);
    toast(
      stillPrivate
        ? { title: `Created “${title}”, but it's still private`, description: "We couldn't make it public. Use Make public in the planner's toolbar.", tone: "warning" }
        : { title: `Created “${title}”`, tone: "success" },
    );
    router.push(`/trips/${id}/edit`);
  }

  const newTripButton = (
    <Button id={NEW_TRIP_ID} variant="primary" iconStart="plus" onClick={() => setCreating(true)}>
      New itinerary
    </Button>
  );

  let content: ReactNode;
  if (!outcome) {
    content = slow?.key !== key ? null : slow.long ? <PlaneLoader message="Still loading your itineraries…" /> : <TripsSkeleton />;
  } else if (outcome.kind === "forbidden") {
    content = (
      <NoAccess
        title="You can't open these itineraries"
        description="This account doesn't have access to itineraries. Go back to the home page to keep exploring."
      />
    );
  } else if (outcome.kind === "error") {
    content = (
      <ErrorState
        scene={outcome.offline ? "offline" : "serverError"}
        title="We couldn't load your itineraries"
        description={
          outcome.offline
            ? "Check your connection, then try again. Your itineraries are safe."
            : "Something went wrong on our side. Your itineraries are safe; please try again in a moment."
        }
        onRetry={() => setReload((n) => n + 1)}
      />
    );
  } else if (outcome.data.total === 0) {
    content = (
      <EmptyState
        scene="noTrips"
        title="No itineraries yet"
        description="Start an itinerary and plan it day by day."
        actions={newTripButton}
      />
    );
  } else {
    content = (
      <CollectionGrid min={300}>
        {outcome.data.items.map((trip) => (
          <li key={trip.id}>
            <TripCard
              trip={trip}
              countries={trip.countryIds.map((code) => countryName.get(code) ?? regionNames.of(code) ?? code).join(", ")}
              onDelete={() => {
                setDeleteError(undefined);
                setDeleting({ trip, open: true });
              }}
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
            title="My itineraries"
            meta={known && known.total > 0 ? `${known.total} ${known.total === 1 ? "itinerary" : "itineraries"}` : undefined}
            actions={known && known.total > 0 ? newTripButton : undefined}
          />
        }
        footer={
          known && known.total > PAGE_SIZE ? (
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={known.total}
              size="md"
              onPageChange={(p) => router.push(p > 1 ? `/trips?page=${p}` : "/trips")}
            />
          ) : undefined
        }
      >
        {content}
      </CollectionLayout>

      <NewTripDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={created}
        countries={countries}
        countriesFailed={countriesFailed}
        onRetryCountries={() => {
          setCountriesFailed(false);
          setCountriesReload((n) => n + 1);
        }}
      />

      <div ref={confirmRef}>
        {deleting ? (
          <ConfirmDialog
            open={deleting.open}
            tone="destructive"
            title={<span className={styles.wrap}>Delete “{deleting.trip.title}”?</span>}
            body="Its days, activities, budget entries and photos are deleted for good. Copies other travelers made are not affected."
            details={[
              { label: "Days", value: dayLabel(deleting.trip.dayCount) },
              { label: "Visibility", value: VISIBILITY[deleting.trip.visibility].label },
            ]}
            // Type-to-confirm only when there is planning to lose; an empty trip goes with one click.
            confirmText={deleting.trip.dayCount > 0 ? "delete" : undefined}
            confirmLabel="Delete itinerary"
            cancelLabel={CANCEL_LABEL}
            busyLabel="Deleting…"
            error={deleteError}
            onCancel={() => setDeleting({ trip: deleting.trip, open: false })}
            onConfirm={confirmDelete}
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * A card holds buttons, so it is not one big link (09-components).
 */
function TripCard({ trip, countries, onDelete }: { trip: TripSummary; countries: string; onDelete: () => void }) {
  const visibility = VISIBILITY[trip.visibility];
  const dates = trip.dayCount > 0 ? formatDateRange(trip.startDate, lastDay(trip.startDate, trip.dayCount)) : `Starts ${formatDate(trip.startDate)}`;
  return (
    <Card as="article" className={styles.card}>
      <div className={styles.cardTop}>
        <span className="dg-overline">{timing(trip.startDate, trip.dayCount, today())}</span>
        {/* Delete stays one step away: opening the planner is the card's main action. */}
        <Popover
          label={`Actions for ${trip.title}`}
          width={200}
          trigger={(props) => <IconButton icon="more" label={`Actions for ${trip.title}`} {...props} />}
        >
          {(close) => (
            <MenuList>
              <li>
                <button type="button" onClick={() => { close(); onDelete(); }}>
                  <Icon name="trash" size={16} />
                  Delete itinerary
                </button>
              </li>
            </MenuList>
          )}
        </Popover>
      </div>
      <h2 className={styles.cardTitle}>{trip.title}</h2>
      <ul className={styles.facts}>
        <li>
          <Icon name="calendar" size={16} />
          <span>{dates} · {dayLabel(trip.dayCount)}</span>
        </li>
        <li>
          <Icon name="pin" size={16} />
          <span className={styles.clamp}>{countries}</span>
        </li>
        <li>
          <Icon name={visibility.icon} size={16} />
          <span>{visibility.label}</span>
        </li>
      </ul>
      <ButtonLink href={`/trips/${trip.id}/edit`} variant="secondary" iconStart="pen" className={styles.open} aria-label={`Open planner for ${trip.title}`}>
        Open planner
      </ButtonLink>
    </Card>
  );
}

/** Loading (300ms–2s): cards shaped like the real ones, announced once (07-motion). */
function TripsSkeleton() {
  return (
    <SkeletonGroup label="Loading your itineraries">
      <CollectionGrid min={300}>
        {[0, 1, 2].map((i) => (
          <li key={i}>
            <Card className={styles.skeletonCard}>
              <Skeleton width="30%" height={24} radius="pill" />
              <Skeleton width="80%" height={24} />
              <SkeletonText lines={3} />
            </Card>
          </li>
        ))}
      </CollectionGrid>
    </SkeletonGroup>
  );
}

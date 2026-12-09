"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { EmptyState } from "@/src/components/brand";
import { DataTable, DataTableLayout, NoAccess, PageHeader, Pagination, type Column } from "@/src/components/layouts";
import { Alert, Button, ButtonLink, Spinner, StatusBadge } from "@/src/components/ui";
import { ApiError, api, fieldErrors } from "@/src/lib/api";
import { formatDateRange } from "@/src/lib/format";
import { ReservationDrawer, guestName } from "./ReservationDrawer";
import { ReservationFilters } from "./ReservationFilters";
import {
  PAGE_SIZE,
  hasFilters,
  plural,
  reservationsHref,
  todayIn,
  type ReservationFilters as Filters,
  type ReservationRow,
  type ReservationsPage,
  type ReservationsQuery,
} from "./reservations-query";
import styles from "./Reservations.module.css";

/** What one fetch returned; `view` is the URL it answers. */
type Result = { view: string } & ({ data: ReservationsPage; error?: never } | { error: ApiError; data?: never });

const uniq = (values: string[]) => [...new Set(values)];

const COLUMNS: Column<ReservationRow>[] = [
  {
    id: "guest",
    header: "Guest",
    primary: true,
    width: "22%",
    cell: (row) => (row.guest.name ? row.guest.name : <span className={styles.muted}>{guestName(row)}</span>),
  },
  {
    id: "reference",
    header: "Reference",
    width: "14%",
    cell: (row) => (row.bookingReference ? <span className="dg-mono">{row.bookingReference}</span> : <span className={styles.muted}>Not set</span>),
  },
  {
    id: "stay",
    header: "Stay",
    width: "22%",
    cell: (row) => (
      <span className={styles.cellStack}>
        <span>{formatDateRange(row.checkInDate, row.checkOutDate)}</span>
        <span className={styles.cellMeta}>{plural(row.nightCount, "night", "nights")}</span>
      </span>
    ),
  },
  {
    id: "rooms",
    header: "Rooms",
    width: "18%",
    cell: (row) => (
      <span className={styles.cellStack}>
        <span>{row.rooms.map((room) => room.roomNumber).join(", ")}</span>
        <span className={styles.cellMeta}>{uniq(row.rooms.map((room) => room.roomType)).join(", ")}</span>
      </span>
    ),
  },
  { id: "guests", header: "Guests", align: "end", width: "9%", cell: (row) => row.guestCount },
  { id: "status", header: "Status", width: "15%", cell: (row) => <StatusBadge kind="booking" status={row.status} /> },
];

const asApiError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again."));

/**
 * M-17 · The reservations of the moderator's hotel (HTL-22), read only. Filters and page live in
 * the URL; `query` is that URL, parsed on the server. The API lists the earliest check-in first.
 */
export function Reservations({ hotelId, query }: { hotelId: string; query: ReservationsQuery }) {
  const router = useRouter();
  const view = reservationsHref(query);
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, setAttempt] = useState(0);
  // The controls move at once, and a second quick change builds on the first.
  const [shown, setShown] = useOptimistic(query);
  const [navigating, startTransition] = useTransition();
  const [timeZone, setTimeZone] = useState<string | null>(); // undefined while loading, null if it failed
  const [drawerRow, setDrawerRow] = useState<ReservationRow | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // A drawer opened by a link has no opener to return focus to (see closeDrawer).
  const autoOpened = useRef(false);
  const backLink = useRef<HTMLAnchorElement>(null);

  // Check-in dates are the hotel's local dates, so "today" is the hotel's. "Arriving today" waits for
  // it; if it fails, the viewer's today is used and the filters say so.
  useEffect(() => {
    api<{ timeZone?: string }>(`/hotels/${hotelId}`)
      .then((hotel) => setTimeZone(hotel.timeZone))
      .catch(() => setTimeZone(null));
  }, [hotelId]);

  useEffect(() => {
    let live = true; // a newer URL or a retry makes this answer stale
    const { status, arrival, from, to, reference, page } = query;
    api<ReservationsPage>(`/hotels/${hotelId}/reservations`, { query: { status, checkInDate: arrival, from, to, reference, page, limit: PAGE_SIZE } })
      .then((data) => {
        if (!live) return;
        const last = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
        if (page > last) {
          // A page past the end (an old link, or rows that changed): show the last one instead.
          router.replace(reservationsHref({ ...query, page: last }), { scroll: false });
          return;
        }
        setResult({ view, data });
        // A link from a booked night (M-15) opens that reservation straight away.
        if (reference && data.items.length === 1) {
          setDrawerRow(data.items[0]);
          setDrawerOpen(true);
          autoOpened.current = true;
        }
      })
      .catch((err: unknown) => {
        if (!live) return;
        const error = asApiError(err);
        // api() already sends an expired session to sign in.
        if (error.code === "SESSION_EXPIRED") return;
        if (error.status === 401) {
          router.replace(`/sign-in?next=${encodeURIComponent(view)}`);
          return;
        }
        setResult({ view, error });
      });
    return () => {
      live = false;
    };
  }, [hotelId, query, view, attempt, router]);

  // Closing a drawer that a link opened lands on the way back to the calendar, at the top of the page.
  const closeDrawer = () => {
    setDrawerOpen(false);
    if (!autoOpened.current) return;
    autoOpened.current = false;
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0 });
      backLink.current?.focus({ preventScroll: true });
    });
  };

  const goTo = (next: ReservationsQuery) => {
    startTransition(() => {
      setShown(next);
      router.push(reservationsHref(next), { scroll: false });
    });
  };
  const applyFilters = (filters: Filters) => goTo({ ...filters, page: 1 });
  const retry = () => {
    setResult(null);
    setAttempt((n) => n + 1);
  };
  const today = useMemo(() => (timeZone === undefined ? undefined : () => todayIn(timeZone ?? undefined)), [timeZone]);
  // Remounting the filters also drops dates typed but never applied.
  const [filtersKey, setFiltersKey] = useState(0);
  const clearFilters = () => {
    setFiltersKey((k) => k + 1);
    applyFilters({});
    // This button goes away once rows come back; the remounted form's first field takes focus.
    requestAnimationFrame(() => document.querySelector<HTMLElement>('form[aria-label="Filter reservations"] select')?.focus());
  };

  const loading = navigating || result?.view !== view;
  const error = loading ? undefined : result?.error;
  // While loading, the last total keeps the pagination (and focus on it) in place.
  const total = result?.data?.total;
  const filtered = hasFilters(query);

  if (error?.status === 403) {
    return <NoAccess description="Only the moderator of this hotel can see its reservations." homeHref="/manage" />;
  }

  const count = loading
    ? "Loading reservations…"
    : total === undefined
      ? ""
      : query.reference
        ? total === 0
          ? "No reservation has this reference"
          : plural(total, "reservation", "reservations")
        : filtered
        ? `${plural(total, "reservation", "reservations")} ${total === 1 ? "matches" : "match"} these filters`
        : plural(total, "reservation", "reservations");

  let content;
  if (error?.status === 404) {
    content = (
      <EmptyState
        compact
        icon="hotel"
        title="Your hotel isn't active"
        description="An admin has deactivated your hotel, so its reservations can't be shown. Contact an admin if you think this is a mistake."
      />
    );
  } else if (error) {
    const invalid = error.code === "VALIDATION_FAILED";
    content = (
      <Alert
        tone="danger"
        title={invalid ? "We couldn't use those filters" : "We couldn't load reservations"}
        action={
          invalid ? (
            <Button size="sm" onClick={clearFilters}>Clear filters</Button>
          ) : (
            <Button size="sm" onClick={retry}>Try again</Button>
          )
        }
      >
        {invalid ? "Check the dates and try again, or clear the filters." : error.message}
      </Alert>
    );
  } else {
    content = (
      <div className={styles.tableWrap}>
        <DataTable
          caption="Reservations, earliest check-in first"
          columns={COLUMNS}
          rows={result?.data?.items ?? []}
          getRowId={(row) => row.id}
          loading={loading}
          onRowOpen={(row) => {
            setDrawerRow(row);
            setDrawerOpen(true);
          }}
          empty={
            filtered ? (
              <EmptyState
                compact
                icon="search"
                title="No reservations match these filters"
                description="Try another date or status, or clear the filters to see every reservation."
                actions={<Button onClick={clearFilters}>Clear filters</Button>}
              />
            ) : (
              <EmptyState
                compact
                icon="ticket"
                title="No reservations yet"
                description="When guests book a stay and pay, their reservations appear here."
              />
            )
          }
        />
      </div>
    );
  }

  return (
    <DataTableLayout
      header={
        <PageHeader
          density="compact"
          title="Reservations"
          meta={
            <span className={styles.metaRow} role="status">
              <span>{count}</span>
              {loading ? <Spinner size={16} label="" /> : null}
            </span>
          }
        />
      }
      // `views`, not `toolbar`: that group sizes to its content, so the form reflowed when an error appeared.
      views={
        <>
          {shown.reference ? (
            <p className={styles.referenceRow}>
              <span>
                Showing reservation <span className="dg-mono" translate="no">{shown.reference}</span>
              </span>
              <ButtonLink href="/manage/reservations" size="sm" variant="ghost">Show all reservations</ButtonLink>
              <ButtonLink ref={backLink} href="/manage/rooms" size="sm" variant="ghost" iconStart="chevronLeft">Rooms &amp; availability</ButtonLink>
            </p>
          ) : null}
          <ReservationFilters key={filtersKey} query={shown} serverErrors={fieldErrors(error)} today={today} todayIsLocal={timeZone === null} onApply={applyFilters} />
        </>
      }
      pagination={
        total && !error ? (
          <Pagination page={shown.page} pageSize={PAGE_SIZE} total={total} onPageChange={(page) => goTo({ ...shown, page })} />
        ) : null
      }
      drawer={<ReservationDrawer row={drawerRow} open={drawerOpen} timeZone={timeZone ?? undefined} onClose={closeDrawer} />}
    >
      {content}
    </DataTableLayout>
  );
}

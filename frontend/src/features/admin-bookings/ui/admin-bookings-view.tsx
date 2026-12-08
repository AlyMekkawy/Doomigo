"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useOptimistic, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { EmptyState } from "@/src/components/brand";
import { DataTable, DataTableLayout, NoAccess, PageHeader, Pagination, type Column } from "@/src/components/layouts";
import { Alert, Button, Icon, Spinner, StatusBadge } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { cx } from "@/src/lib/cx";
import { formatDate, formatMoney } from "@/src/lib/format";
import { createGetBookingDetailUseCase } from "../application/get-booking-detail.use-case";
import { createListAdminBookingsUseCase } from "../application/list-admin-bookings.use-case";
import {
  BOOKINGS_PAGE_SIZE,
  buildAdminBookingsHref,
  hasBookingFilters,
  lastBookingsPage,
  MAX_BOOKINGS_PAGE,
  providerNames,
  travelDates,
} from "../domain/admin-booking.rules";
import type {
  AdminBookingRow,
  AdminBookingsPage,
  AdminBookingType,
  ListAdminBookingsQuery,
} from "../domain/admin-booking.types";
import { createAdminBookingsHttpGateway } from "../infrastructure/admin-bookings.http-gateway";
import { AdminBookingsFilters } from "./admin-bookings-filters";
import { BookingDrawer } from "./booking-drawer";
import styles from "./admin-bookings-view.module.css";

const gateway = createAdminBookingsHttpGateway(api);
const listAdminBookings = createListAdminBookingsUseCase(gateway);
const getBookingDetail = createGetBookingDetailUseCase(gateway);

const TYPE_VIEWS: Array<{ type: AdminBookingType | undefined; label: string }> = [
  { type: undefined, label: "All" },
  { type: "FLIGHT", label: "Flights" },
  { type: "HOTEL", label: "Hotels" },
];

const COLUMNS: Column<AdminBookingRow>[] = [
  {
    id: "reference",
    header: "Reference",
    primary: true,
    width: "140px",
    cell: (row) =>
      row.reference ? (
        <span className="dg-mono">{row.reference}</span>
      ) : (
        <>
          <span className={styles.muted}>Not confirmed</span>
          {/* Several rows can say "Not confirmed": tell their open buttons apart for screen readers. */}
          <span className="dg-sr-only">, {row.user?.name ?? "deleted user"}, booked {formatDate(row.bookedAt, "UTC")}</span>
        </>
      ),
  },
  {
    id: "traveler",
    header: "Traveler",
    width: "220px",
    cell: (row) =>
      row.user ? (
        <span className={styles.cellStack}>
          <span>{row.user.name}</span>
          <span className={styles.cellMeta} title={row.user.email}>{row.user.email}</span>
        </span>
      ) : (
        <span className={styles.muted}>Deleted user</span>
      ),
  },
  {
    id: "provider",
    header: "Provider",
    width: "200px",
    cell: (row) => (
      <span className={styles.providerCell}>
        <Icon name={row.type === "FLIGHT" ? "plane" : "hotel"} size={16} className={styles.typeIcon} label={row.type === "FLIGHT" ? "Flight" : "Hotel"} />
        {providerNames(row)}
      </span>
    ),
  },
  {
    id: "dates",
    header: "Travel dates",
    width: "260px",
    // Wrap only at the arrow, never inside a date or time.
    cell: (row) => {
      const [start, end] = travelDates(row).split(" → ");
      return (
        <span className="dg-tnum">
          <span className={styles.nowrap}>{start}</span>
          {end ? <> <span className={styles.nowrap}>→ {end}</span></> : null}
        </span>
      );
    },
  },
  {
    id: "amount",
    header: "Amount",
    align: "end",
    width: "130px",
    cell: (row) => <span className="dg-tnum">{formatMoney(row.amount.totalMinor, row.amount.currency)}</span>,
  },
  { id: "status", header: "Status", width: "160px", cell: (row) => <StatusBadge kind="booking" status={row.status} /> },
  { id: "booked", header: "Booked", align: "end", width: "150px", cell: (row) => <span className={styles.nowrap}>{formatDate(row.bookedAt, "UTC")}</span> },
];

/** What one fetch returned; `view` is the URL it answers. */
type Result = { view: string } & ({ data: AdminBookingsPage; error?: never } | { error: ApiError; data?: never });

/** M-05 · Read-only list of every flight and hotel booking (ACC-17). Filters and page live in the URL. */
export function AdminBookingsView({ query }: { query: ListAdminBookingsQuery }) {
  const router = useRouter();
  const view = buildAdminBookingsHref(query);
  const [result, setResult] = useState<Result | null>(null);
  const [version, setVersion] = useState(0);
  const [shownQuery, setShownQuery] = useOptimistic(query);
  const [isNavigating, startTransition] = useTransition();
  const [opened, setOpened] = useState<AdminBookingRow | null>(null);

  const tablePanelId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    let live = true; // a newer query or retry makes this answer stale
    listAdminBookings(query)
      .then((data) => {
        if (!live) return;
        const lastPage = lastBookingsPage(data.total, query.limit);
        if (query.page > lastPage) {
          router.replace(buildAdminBookingsHref({ ...query, page: lastPage }), { scroll: false });
          return;
        }
        setResult({ view, data });
      })
      .catch((err: unknown) => {
        if (!live) return;
        const error = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again.");
        // api() already redirects an expired session; this is a cookie that no longer counts at all.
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
  }, [query, view, version, router]);

  const isLoading = isNavigating || result?.view !== view;
  const error = isLoading ? undefined : result?.error;
  // While loading, the last total keeps the pagination (and keyboard focus on it) in place.
  const total = result?.data?.total;

  if (error?.status === 403) {
    return <NoAccess description="Only administrators can see every booking." homeHref="/manage" />;
  }

  const goTo = (next: ListAdminBookingsQuery) => {
    startTransition(() => {
      setShownQuery(next);
      router.push(buildAdminBookingsHref(next), { scroll: false });
    });
  };
  const retry = () => {
    setResult(null);
    setVersion((v) => v + 1);
  };

  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = TYPE_VIEWS.findIndex((v) => v.type === shownQuery.type);
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % TYPE_VIEWS.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + TYPE_VIEWS.length) % TYPE_VIEWS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = TYPE_VIEWS.length - 1;
    else return;
    event.preventDefault();
    tabRefs.current[next]?.focus();
    goTo({ ...shownQuery, type: TYPE_VIEWS[next].type, page: 1 });
  }

  let countText = "";
  if (isLoading) countText = "Loading bookings…";
  else if (total !== undefined) countText = `${total.toLocaleString()} ${total === 1 ? "booking" : "bookings"}`;

  // A 400 on the date filters shows on the fields; any other failure is a failed page.
  const allFieldErrors = error?.status === 400 ? fieldErrors(error) : {};
  const filterErrors = { from: allFieldErrors.from, to: allFieldErrors.to };
  const dateError = Boolean(filterErrors.from || filterErrors.to);
  const filtered = hasBookingFilters(shownQuery);
  const activeTab = TYPE_VIEWS.findIndex((v) => v.type === shownQuery.type);

  return (
    <DataTableLayout
      header={
        <PageHeader
          density="compact"
          title="All bookings"
          meta={
            <span className={styles.metaRow}>
              <span role="status">{countText ? `${countText} · read only` : "Read only"}</span>
              {isLoading && result ? <Spinner size={16} label="Updating bookings" /> : null}
            </span>
          }
        />
      }
      views={
        // Not the shared Tabs: it renders each tab's panel itself, while DataTableLayout keeps the
        // table outside the views slot. The tabs control that one table region (tablePanelId).
        <div role="tablist" aria-label="Booking type" className={styles.tabs} onKeyDown={onTabKeyDown}>
          {TYPE_VIEWS.map((v, index) => {
            const active = v.type === shownQuery.type;
            return (
              <button
                key={v.label}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                type="button"
                role="tab"
                id={`${tablePanelId}-tab-${index}`}
                aria-controls={tablePanelId}
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className={cx(styles.tab, active && styles.tabActive)}
                onClick={() => goTo({ ...shownQuery, type: v.type, page: 1 })}
              >
                {v.label}
              </button>
            );
          })}
        </div>
      }
      toolbar={<AdminBookingsFilters query={shownQuery} serverErrors={filterErrors} onApply={goTo} />}
      pagination={
        total !== undefined && total > shownQuery.limit ? (
          <Pagination
            page={shownQuery.page}
            pageSize={shownQuery.limit}
            total={Math.min(total, MAX_BOOKINGS_PAGE * BOOKINGS_PAGE_SIZE)}
            onPageChange={(page) => goTo({ ...shownQuery, page })}
          />
        ) : null
      }
      drawer={<BookingDrawer booking={opened} onClose={() => setOpened(null)} load={getBookingDetail} />}
    >
      <div id={tablePanelId} role="tabpanel" aria-labelledby={`${tablePanelId}-tab-${activeTab}`}>
        {error && !dateError ? (
          <Alert
            tone="danger"
            title="Couldn't load bookings"
            className={styles.errorBanner}
            action={
              <Button size="sm" variant="secondary" onClick={retry}>
                Try again
              </Button>
            }
          >
            {error.message}
          </Alert>
        ) : (
          <DataTable
            caption="All flight and hotel bookings"
            columns={COLUMNS}
            rows={isLoading || error ? [] : (result?.data?.items ?? [])}
            getRowId={(row) => `${row.type}:${row.id}`}
            loading={isLoading}
            onRowOpen={(row) => setOpened(row)}
            empty={
              dateError ? (
                <EmptyState
                  compact
                  icon="calendar"
                  title="Fix the dates to see bookings"
                  description="The date filter above couldn't be used. Change the dates or clear the filters."
                />
              ) : filtered || error ? (
                <EmptyState
                  compact
                  icon="ticket"
                  title="No bookings match these filters"
                  description="Try another status or date range, or clear the filters above."
                />
              ) : (
                <EmptyState
                  compact
                  icon="ticket"
                  title="No bookings yet"
                  description="Flight and hotel bookings appear here as soon as travelers make them."
                />
              )
            }
          />
        )}
      </div>
    </DataTableLayout>
  );
}

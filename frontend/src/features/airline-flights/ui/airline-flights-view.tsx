"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { EmptyState } from "@/src/components/brand";
import {
  DataTable,
  DataTableLayout,
  PageHeader,
  Pagination,
  type Column,
} from "@/src/components/layouts";
import {
  Alert,
  Button,
  ButtonLink,
  Icon,
  IconButton,
  MenuList,
  Popover,
  Spinner,
  StatusBadge,
} from "@/src/components/ui";
import { api } from "@/src/lib/api";
import { cx } from "@/src/lib/cx";
import { formatDate, formatLocalTime } from "@/src/lib/format";
import { statusDisplay } from "@/src/lib/status";
import { DomainError } from "@/src/shared/errors/domain-error";
import {
  createListAirlineFlightsUseCase,
  type ListAirlineFlightsResult,
} from "../application/list-airline-flights.use-case";
import {
  DEFAULT_FLIGHTS_LIMIT,
  formatFlightRoute,
  isFlightEditable,
  normalizeAirlineFlightsQuery,
  summarizeCabinSeats,
} from "../domain/flight.rules";
import type {
  AirlineFlight,
  AirlineFlightsPage,
  FlightStatus,
  ListAirlineFlightsQuery,
} from "../domain/flight.types";
import { createAirlineFlightsHttpGateway } from "../infrastructure/flight.http-gateway";
import styles from "./airline-flights-view.module.css";

const STATUS_VIEWS: Array<{ label: string; status?: FlightStatus }> = [
  { label: "All" },
  { label: "Scheduled", status: "SCHEDULED" },
  { label: "Departed", status: "DEPARTED" },
  { label: "Cancelled", status: "CANCELLED" },
];

function buildFlightsHref(query: { status?: FlightStatus; page?: number }): string {
  const params = new URLSearchParams();
  if (query.status) params.set("status", query.status);
  if (query.page && query.page > 1) params.set("page", String(query.page));
  const qs = params.toString();
  return qs ? `/manage/flights?${qs}` : "/manage/flights";
}

function queryKey(query: ListAirlineFlightsQuery): string {
  return `${query.status ?? "ALL"}:${query.page}:${query.limit}`;
}

function renderSeatsCell(flight: AirlineFlight) {
  const { byCabin } = summarizeCabinSeats(flight.cabins);
  if (byCabin.length === 0) {
    return <span className={styles.metaLine}>No cabins configured</span>;
  }
  return (
    <span className={cx(styles.cabins, "dg-tnum")}>
      {byCabin.map((cabin) => (
        <span key={cabin.cabinClass} className={styles.cabinChip} title={cabin.label}>
          {cabin.shortLabel}{" "}
          <strong>
            {cabin.seatsAvailable}/{cabin.capacity}
          </strong>
        </span>
      ))}
    </span>
  );
}

const COLUMNS: Column<AirlineFlight>[] = [
  {
    id: "flightNumber",
    header: "Flight",
    primary: true,
    width: "110px",
    cell: (row) => <span className="dg-mono">{row.flightNumber}</span>,
  },
  {
    id: "route",
    header: "Route",
    width: "128px",
    cell: (row) => <span className="dg-mono">{formatFlightRoute(row)}</span>,
  },
  {
    id: "departure",
    header: "Local departure",
    width: "270px",
    cell: (row) => (
      <div className={styles.departure}>
        <span>
          {formatDate(row.departureLocal)} ·{" "}
          <span className="dg-mono dg-tnum">{formatLocalTime(row.departureLocal)}</span>
        </span>
        <span className={styles.metaLine}>
          {row.originAirportId} ({row.originTimeZone}, UTC{row.departureUtcOffset})
        </span>
      </div>
    ),
  },
  {
    id: "status",
    header: "Status",
    width: "144px",
    cell: (row) => <StatusBadge kind="flight" status={row.status} />,
  },
  {
    id: "seats",
    header: "Seats left",
    align: "end",
    cell: renderSeatsCell,
  },
];

export type AirlineFlightsViewProps = {
  airlineId: string;
  initialData: AirlineFlightsPage;
  initialQuery: ListAirlineFlightsQuery;
};

/** M-10 · Airline flights table with async status tabs, stale-while-revalidate cache, and pagination. */
export function AirlineFlightsView({
  airlineId,
  initialData,
  initialQuery,
}: AirlineFlightsViewProps) {
  const router = useRouter();
  const [data, setData] = useState<AirlineFlightsPage>(initialData);
  const [query, setQuery] = useState<ListAirlineFlightsQuery>(initialQuery);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const cacheRef = useRef<Map<string, AirlineFlightsPage>>(
    new Map([[queryKey(initialQuery), initialData]]),
  );
  const inFlightRef = useRef<Map<string, Promise<ListAirlineFlightsResult>>>(new Map());
  const requestSeqRef = useRef(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const listAirlineFlights = useMemo(
    () => createListAirlineFlightsUseCase(createAirlineFlightsHttpGateway(api)),
    [],
  );

  const loadQuery = useCallback(
    async (next: ListAirlineFlightsQuery, options?: { pushHistory?: boolean }) => {
      const key = queryKey(next);
      const cached = cacheRef.current.get(key);
      const requestId = ++requestSeqRef.current;

      setQuery(next);
      setLoadError(null);

      if (options?.pushHistory) {
        const href = buildFlightsHref({ status: next.status, page: next.page });
        window.history.pushState(null, "", href);
      }

      if (cached) {
        setData(cached);
        setIsLoading(false);
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
        setIsRefreshing(false);
      }

      try {
        const pending = !cached ? inFlightRef.current.get(key) : undefined;
        const fresh = await (pending ?? listAirlineFlights(airlineId, next));
        if (requestId !== requestSeqRef.current) return;
        cacheRef.current.set(key, fresh);
        setData(fresh);
      } catch (err) {
        if (requestId !== requestSeqRef.current) return;
        const message =
          err instanceof DomainError
            ? err.message
            : "We couldn't load flights right now. Please try again.";
        setLoadError(message);
      } finally {
        if (requestId === requestSeqRef.current) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [airlineId, listAirlineFlights],
  );

  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      const parsed = normalizeAirlineFlightsQuery({
        status: params.get("status") ?? undefined,
        page: params.get("page") ?? undefined,
        limit: params.get("limit") ?? String(DEFAULT_FLIGHTS_LIMIT),
      });
      void loadQuery(parsed);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [loadQuery]);

  useEffect(() => {
    if (isLoading || loadError || query.page * query.limit >= data.total) return;

    const nextQuery: ListAirlineFlightsQuery = {
      status: query.status,
      page: query.page + 1,
      limit: query.limit,
    };
    const nextKey = queryKey(nextQuery);
    if (cacheRef.current.has(nextKey) || inFlightRef.current.has(nextKey)) return;

    const promise = listAirlineFlights(airlineId, nextQuery)
      .then((res) => {
        cacheRef.current.set(nextKey, res);
        return res;
      })
      .finally(() => {
        inFlightRef.current.delete(nextKey);
      });
    promise.catch(() => undefined);
    inFlightRef.current.set(nextKey, promise);
  }, [airlineId, data.total, isLoading, listAirlineFlights, loadError, query]);

  const selectView = (status?: FlightStatus, page = 1) => {
    const next: ListAirlineFlightsQuery = { status, page, limit: query.limit };
    void loadQuery(next, { pushHistory: true });
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const idx = STATUS_VIEWS.findIndex((v) => v.status === query.status);
    let nextIdx = -1;
    if (event.key === "ArrowRight") nextIdx = (idx + 1) % STATUS_VIEWS.length;
    else if (event.key === "ArrowLeft") nextIdx = (idx - 1 + STATUS_VIEWS.length) % STATUS_VIEWS.length;
    else if (event.key === "Home") nextIdx = 0;
    else if (event.key === "End") nextIdx = STATUS_VIEWS.length - 1;
    if (nextIdx < 0) return;
    event.preventDefault();
    selectView(STATUS_VIEWS[nextIdx].status, 1);
    tabRefs.current[nextIdx]?.focus();
  };

  const isUnfilteredEmpty = !isLoading && data.total === 0 && !query.status;
  const activeLabel = query.status ? statusDisplay("flight", query.status).label : null;
  const countText = `${data.total.toLocaleString()} ${data.total === 1 ? "flight" : "flights"}`;

  return (
    <DataTableLayout
      header={
        <PageHeader
          density="compact"
          title="Flights"
          meta={
            <span className={styles.metaRow}>
              <span>
                {isLoading
                  ? activeLabel
                    ? `Loading ${activeLabel.toLowerCase()} flights…`
                    : "Loading flights…"
                  : activeLabel
                    ? `${countText} · ${activeLabel}`
                    : countText}
              </span>
              {isLoading || isRefreshing ? (
                <Spinner size={16} label="Updating flights" />
              ) : null}
            </span>
          }
          actions={
            isUnfilteredEmpty ? undefined : (
              <ButtonLink href="/manage/flights/new" variant="primary" iconStart="plus">
                New flight
              </ButtonLink>
            )
          }
        />
      }
      views={
        <div
          role="tablist"
          aria-label="Flight status"
          className={styles.tabs}
          onKeyDown={onTabKeyDown}
        >
          {STATUS_VIEWS.map((view, index) => {
            const active = view.status === query.status;
            return (
              <button
                key={view.label}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className={cx(styles.tab, active && styles.tabActive)}
                onClick={() => selectView(view.status, 1)}
              >
                {view.label}
              </button>
            );
          })}
        </div>
      }
      pagination={
        data.total > 0 ? (
          <Pagination
            page={query.page}
            pageSize={query.limit}
            total={data.total}
            onPageChange={(nextPage) => selectView(query.status, nextPage)}
          />
        ) : null
      }
    >
      {loadError ? (
        <Alert
          tone="danger"
          title="Couldn't load flights"
          className={styles.errorBanner}
          action={
            <Button size="sm" variant="secondary" onClick={() => void loadQuery(query)}>
              Try again
            </Button>
          }
        >
          {loadError}
        </Alert>
      ) : null}
      <div className={styles.tableWrap}>
        <DataTable
          caption="Airline flights"
          columns={COLUMNS}
          rows={data.items}
          getRowId={(row) => row.id}
          loading={isLoading}
          onRowOpen={(row) => router.push(`/manage/flights/${row.id}`)}
          rowActions={(row) => (
            <Popover
              label={`Actions for flight ${row.flightNumber}`}
              trigger={(triggerProps) => (
                <IconButton
                  icon="more"
                  size="sm"
                  label={`Actions for flight ${row.flightNumber}`}
                  {...triggerProps}
                />
              )}
            >
              <MenuList>
                <li>
                  <Link href={`/manage/flights/${row.id}/bookings`}>
                    <Icon name="ticket" size={16} />
                    <span>Bookings</span>
                  </Link>
                </li>
                <li>
                  <Link href={`/manage/flights/${row.id}`}>
                    <Icon name="pen" size={16} />
                    <span>{isFlightEditable(row.status) ? "Edit flight" : "View flight"}</span>
                  </Link>
                </li>
              </MenuList>
            </Popover>
          )}
          empty={
            activeLabel ? (
              <EmptyState
                compact
                icon="plane"
                title={`No ${activeLabel.toLowerCase()} flights`}
                description="Try another status tab or view every flight for your airline."
                actions={
                  <Button variant="secondary" onClick={() => selectView(undefined, 1)}>
                    Show all flights
                  </Button>
                }
              />
            ) : (
              <EmptyState
                compact
                icon="plane"
                title="No flights yet"
                description="Create your first flight to publish its route, local schedule, and cabin inventory."
                actions={
                  <ButtonLink href="/manage/flights/new" variant="primary" iconStart="plus">
                    New flight
                  </ButtonLink>
                }
              />
            )
          }
        />
      </div>
    </DataTableLayout>
  );
}

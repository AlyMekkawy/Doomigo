"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { EmptyState } from "@/src/components/brand";
import {
  DataTable,
  DataTableLayout,
  PageHeader,
  Pagination,
  type Column,
} from "@/src/components/layouts";
import {
  ButtonLink,
  Icon,
  IconButton,
  MenuList,
  Popover,
  StatusBadge,
} from "@/src/components/ui";
import { cx } from "@/src/lib/cx";
import { formatDate, formatLocalTime } from "@/src/lib/format";
import { statusDisplay } from "@/src/lib/status";
import {
  formatFlightRoute,
  isFlightEditable,
  summarizeCabinSeats,
} from "../domain/flight.rules";
import type {
  AirlineFlight,
  AirlineFlightsPage,
  FlightStatus,
  ListAirlineFlightsQuery,
} from "../domain/flight.types";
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
    cell: (row) => <span className="dg-mono">{row.flightNumber}</span>,
  },
  {
    id: "route",
    header: "Route",
    cell: (row) => <span className="dg-mono">{formatFlightRoute(row)}</span>,
  },
  {
    id: "departure",
    header: "Local departure",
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
  data: AirlineFlightsPage;
  query: ListAirlineFlightsQuery;
};

/** M-10 · Airline flights table with URL-backed status tabs, pagination, and manifest/edit links. */
export function AirlineFlightsView({ data, query }: AirlineFlightsViewProps) {
  const router = useRouter();
  const isUnfilteredEmpty = data.total === 0 && !query.status;
  const activeLabel = query.status ? statusDisplay("flight", query.status).label : null;
  const countText = `${data.total.toLocaleString()} ${data.total === 1 ? "flight" : "flights"}`;

  return (
    <DataTableLayout
      header={
        <PageHeader
          density="compact"
          title="Flights"
          meta={activeLabel ? `${countText} · ${activeLabel}` : countText}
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
        <nav aria-label="Flight status" className={styles.tabs}>
          {STATUS_VIEWS.map((view) => {
            const active = view.status === query.status;
            return (
              <Link
                key={view.label}
                href={buildFlightsHref({ status: view.status, page: 1 })}
                aria-current={active ? "page" : undefined}
                className={cx(styles.tab, active && styles.tabActive)}
              >
                {view.label}
              </Link>
            );
          })}
        </nav>
      }
      pagination={
        data.total > 0 ? (
          <Pagination
            page={data.page}
            pageSize={data.limit}
            total={data.total}
            onPageChange={(nextPage) =>
              router.push(buildFlightsHref({ status: query.status, page: nextPage }))
            }
          />
        ) : null
      }
    >
      <DataTable
        caption="Airline flights"
        columns={COLUMNS}
        rows={data.items}
        getRowId={(row) => row.id}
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
                <ButtonLink href="/manage/flights" variant="secondary">
                  Show all flights
                </ButtonLink>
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
    </DataTableLayout>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { EmptyState } from "@/src/components/brand";
import { DataTable, DataTableLayout, PageHeader, Pagination, type Column } from "@/src/components/layouts";
import { Button, ButtonLink, Icon, RouteName, SegmentedControl, Spinner, StatusBadge, buttonClassName } from "@/src/components/ui";
import { CABIN_LABELS, DIRECTION_LABELS } from "@/src/features/admin-bookings/domain/admin-booking.rules";
import { formatDate, formatLocalTime } from "@/src/lib/format";
import { STATUS_DISPLAY } from "@/src/lib/status";
import { MANIFEST_STATUSES, PAGE_SIZE, manifestHref, type Manifest, type ManifestQuery, type ManifestRow } from "./manifest-query";
import styles from "./FlightManifest.module.css";

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

/** "12A", or why a passenger has none: infants sit on a lap; cancelled bookings released theirs. */
function seatOf(row: ManifestRow, passenger: ManifestRow["passengers"][number]): string {
  if (passenger.seat) return passenger.seat;
  if (passenger.passengerType === "INFANT") return "On a lap";
  return row.status === "CANCELLED" ? "Released" : "No seat chosen";
}

const COLUMNS: Column<ManifestRow>[] = [
  {
    id: "reference",
    header: "Reference",
    primary: true,
    width: "16%",
    cell: (row) => (row.bookingReference ? <span className="dg-mono" translate="no">{row.bookingReference}</span> : <span className={styles.muted}>Not set</span>),
  },
  {
    id: "passengers",
    header: "Passengers and seats",
    width: "40%",
    cell: (row) => (
      <ul className={styles.passengers}>
        {row.passengers.map((p) => (
          <li key={p.id}>
            <span className={styles.name}>{p.fullName}</span>
            <span className={p.seat ? `dg-mono ${styles.seat}` : styles.noSeat}>{seatOf(row, p)}</span>
          </li>
        ))}
      </ul>
    ),
  },
  {
    id: "cabin",
    header: "Cabin",
    width: "18%",
    cell: (row) => (
      <span className={styles.cellStack}>
        <span>{CABIN_LABELS[row.cabin.cabinClass]}</span>
        {/* A round trip lists here on the leg that uses this flight. */}
        {row.direction === "RETURN" ? <span className={styles.cellMeta}>{DIRECTION_LABELS.RETURN} leg of a round trip</span> : null}
      </span>
    ),
  },
  { id: "count", header: "Travelers", align: "end", width: "10%", cell: (row) => <span className="dg-tnum">{row.passengers.length}</span> },
  { id: "status", header: "Status", width: "16%", cell: (row) => <StatusBadge kind="booking" status={row.status} /> },
];

/**
 * M-12 · A flight's manifest (FLT-29), read only: seats left in each cabin, then its bookings, oldest
 * first. The status filter and page live in the URL, and the server loads each one.
 */
export function FlightManifest({ manifest, query }: { manifest: Manifest; query: ManifestQuery }) {
  const router = useRouter();
  const { flight, seatsRemaining, items, total } = manifest;
  // The filter and pager move at once; the table dims until the server's answer arrives.
  const [shown, setShown] = useOptimistic(query);
  const [loading, startTransition] = useTransition();
  const go = (next: ManifestQuery) =>
    startTransition(() => {
      setShown(next);
      router.push(manifestHref(flight.id, next), { scroll: false });
    });
  const showAll = () => go({ page: 1 });

  const statusLabel = shown.status ? STATUS_DISPLAY.booking[shown.status].label.toLowerCase() : null;
  const count = loading
    ? "Loading bookings…"
    : statusLabel
      ? `${plural(total, "booking", "bookings")} ${statusLabel}`
      : plural(total, "booking", "bookings");

  return (
    <DataTableLayout
      header={
        <PageHeader
          density="compact"
          title={
            <>
              Manifest · <span className="dg-mono" translate="no">{flight.flightNumber}</span>
            </>
          }
          meta={
            <span className={styles.meta}>
              <RouteName from={flight.originAirportId} to={flight.destinationAirportId} />
              <span className="dg-tnum">
                {formatDate(flight.departureLocal)} · {formatLocalTime(flight.departureLocal)} local
              </span>
              <StatusBadge kind="flight" status={flight.status} />
            </span>
          }
          actions={
            <>
              <ButtonLink href={`/manage/flights/${flight.id}`} variant="ghost">Edit flight</ButtonLink>
              {/* A plain link: the browser sends the session cookie and saves the CSV the API returns. */}
              <a className={buttonClassName({ variant: "secondary" })} href={`/api/flights/${flight.id}/passengers/export`} download>
                <Icon name="file" />
                Download passenger list (CSV)
              </a>
            </>
          }
        />
      }
      views={
        <div className={styles.views}>
          <section aria-labelledby="seats-left" className={styles.cabins}>
            <h2 id="seats-left" className={styles.cabinsTitle}>Seats left</h2>
            <dl className={styles.cabinList}>
              {seatsRemaining.map((cabin) => (
                <div key={cabin.cabinId} className={styles.cabin}>
                  <dt>{CABIN_LABELS[cabin.cabinClass]}</dt>
                  <dd className="dg-tnum">
                    <strong>{cabin.seatsRemaining.toLocaleString("en")}</strong> of {cabin.capacity.toLocaleString("en")}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <div className={styles.filterRow}>
            <SegmentedControl
              legend="Booking status"
              name="status"
              value={shown.status ?? "ALL"}
              onChange={(value) => go({ status: value === "ALL" ? undefined : value, page: 1 })}
              options={[{ value: "ALL", label: "All" }, ...MANIFEST_STATUSES.map((status) => ({ value: status, label: STATUS_DISPLAY.booking[status].label }))]}
            />
            <span className={styles.count} role="status">
              {count}
              {loading ? <Spinner size={16} label="" /> : null}
            </span>
          </div>
        </div>
      }
      pagination={total > 0 ? <Pagination page={shown.page} pageSize={PAGE_SIZE} total={total} onPageChange={(page) => go({ ...shown, page })} /> : null}
    >
      <div className={styles.tableWrap}>
        <DataTable
          caption={`Bookings on ${flight.flightNumber}, oldest first`}
          columns={COLUMNS}
          rows={items}
          getRowId={(row) => row.id}
          loading={loading}
          empty={
            statusLabel ? (
              <EmptyState
                compact
                icon="search"
                title={`No ${statusLabel} bookings on this flight`}
                description="Try another status, or show every booking."
                actions={<Button onClick={showAll}>Show all bookings</Button>}
              />
            ) : (
              <EmptyState
                compact
                icon="ticket"
                title="No bookings yet"
                description="Bookings appear here once travelers pay. Seats still on hold aren't listed."
              />
            )
          }
        />
      </div>
    </DataTableLayout>
  );
}

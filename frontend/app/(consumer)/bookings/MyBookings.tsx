"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { EmptyState } from "@/src/components/brand";
import { CollectionLayout, ErrorState, LoadingState, NoAccess, PageHeader, Pagination } from "@/src/components/layouts";
import { ButtonLink, Card, Icon, routeText, SegmentedControl, StatusBadge, Tabs, stretchedLink, useAirports } from "@/src/components/ui";
import { ApiError } from "@/src/lib/api";
import { formatDate, formatDateRange, formatLocalTime, formatMoney } from "@/src/lib/format";
import { emptyCopy, GROUPS, PAGE_SIZE, plural, TYPES, viewHref, type Row, type View } from "./bookings";
import styles from "./Bookings.module.css";

/** What the server page loaded (page.tsx): one page of rows, or the error as plain data. */
export type BookingsResult = { rows: Row[]; total: number } | { error: { status: number; code: string; message: string } };
type Shown = { rows: Row[]; total: number; error?: never } | { error: ApiError; rows?: never; total?: never };

/**
 * C-12 · My bookings (FLT-25, HTL-20). The tab, type filter and page live in the URL.
 * Dynamic SSR (docs/RENDERING.md): the server loads each view; a change of tab, filter or page re-renders it.
 */
export function MyBookings({ view, result }: { view: View; result: BookingsResult }) {
  const router = useRouter();
  const [loading, startTransition] = useTransition();
  const contentRef = useRef<HTMLDivElement>(null);
  const focusList = useRef(false); // the pager unmounts while the next page loads, so focus moves to the list

  const navigate = (change: () => void) => startTransition(change);
  const go = (next: Partial<View>) => navigate(() => router.push(viewHref({ ...view, page: 1, ...next })));
  const shown: Shown | null = loading ? null : "error" in result ? { error: new ApiError(result.error.status, result.error.code, result.error.message) } : result;

  useEffect(() => {
    if (!focusList.current) return;
    focusList.current = false;
    contentRef.current?.focus();
  }, [result]);

  let body;
  if (shown?.error?.status === 403) return <NoAccess title="Bookings are for traveler accounts" description="Moderators manage reservations from the manage area." />;
  if (!shown) body = <LoadingState label="Loading your bookings" />;
  else if (shown.error) body = <ErrorState title="We couldn't load your bookings" onRetry={() => navigate(() => router.refresh())} />;
  else if (shown.rows.length === 0) {
    body = (
      <EmptyState
        compact icon="ticket" {...emptyCopy(view.group, view.type)}
        actions={
          <>
            {view.group !== "CANCELLED" && view.type !== "hotel" && <ButtonLink href="/flights" variant="primary">Search flights</ButtonLink>}
            {view.group !== "CANCELLED" && view.type !== "flight" && <ButtonLink href="/hotels" variant={view.type === "hotel" ? "primary" : "secondary"}>Search hotels</ButtonLink>}
            {view.type !== "all" && <ButtonLink href={viewHref({ ...view, type: "all", page: 1 })} variant="secondary">Show all bookings</ButtonLink>}
          </>
        }
      />
    );
  } else {
    body = <ul className={styles.list} aria-label="Bookings">{shown.rows.map((row) => <BookingRow key={`${row.kind}-${row.item.id}`} row={row} />)}</ul>;
  }

  return (
    <div className={styles.page}>
      <CollectionLayout
        header={
          <PageHeader
            title="My bookings"
            meta="Your flights and stays."
            views={
              <div className={styles.stack}>
                <Tabs label="Booking status" value={view.group.toLowerCase()} onChange={(id) => go({ group: id.toUpperCase() as View["group"] })} tabs={GROUPS.map((g) => ({ id: g.id.toLowerCase(), label: g.label, content: null }))} />
                <div className={styles.filters}>
                  <SegmentedControl legend="Show" value={view.type} onChange={(type) => go({ type })} options={TYPES} />
                </div>
              </div>
            }
          />
        }
        footer={shown && !shown.error && shown.total > PAGE_SIZE ? <Pagination page={view.page} pageSize={PAGE_SIZE} total={shown.total} onPageChange={(page) => { focusList.current = true; navigate(() => router.push(viewHref({ ...view, page }))); }} /> : undefined}
      >
        <div ref={contentRef} tabIndex={-1} className={styles.content} aria-busy={!shown || undefined}>{body}</div>
      </CollectionLayout>
    </div>
  );
}

function BookingRow({ row }: { row: Row }) {
  const airports = useAirports();
  const ref = row.item.bookingReference;
  let href: string, icon: "plane" | "hotel", title: string, dates: string, detail: string;
  if (row.kind === "flight") {
    const { segments, passengers } = row.item;
    const out = segments[0].flight;
    const round = row.item.tripType === "ROUND_TRIP";
    href = `/bookings/flight/${row.item.id}`;
    icon = "plane";
    title = `${routeText(airports, out.originAirportId, out.destinationAirportId)}${round ? ", return" : ""}`;
    dates = `${formatDate(out.departure.local)} · ${formatLocalTime(out.departure.local)}${round && segments[1] ? ` · back ${formatDate(segments[1].flight.departure.local)}` : ""}`;
    detail = `${out.airline.name} · ${plural(passengers.length, "passenger")}`;
  } else {
    const { hotel, rooms, nightCount, checkInDate, checkOutDate } = row.item;
    href = `/bookings/hotel/${row.item.id}`;
    icon = "hotel";
    title = hotel.name ?? "Your stay";
    dates = formatDateRange(checkInDate, checkOutDate);
    detail = `${plural(nightCount, "night")} · ${plural(rooms.length, "room")}`;
  }
  return (
    <li>
      <Card interactive className={styles.row}>
        <div className={styles.main}>
          <Icon name={icon} />
          <div className={styles.text}>
            <h2 className={styles.title}><Link href={href} className={stretchedLink}><span className="dg-sr-only">{row.kind === "flight" ? "Flight: " : "Hotel: "}</span>{title}</Link></h2>
            <span className={styles.sub}>{dates}</span>
            <span className={styles.sub}>{detail} · {ref ? <>Ref <span className="dg-mono">{ref}</span></> : "Not confirmed yet"}</span>
          </div>
        </div>
        <div className={styles.side}>
          <span className={styles.total}>{formatMoney(row.item.price.totalMinor, row.item.price.currency)}</span>
          <StatusBadge kind="booking" status={row.item.status} />
        </div>
      </Card>
    </li>
  );
}

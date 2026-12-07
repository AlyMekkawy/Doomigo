"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { EmptyState } from "@/src/components/brand";
import { CollectionLayout, ErrorState, LoadingState, NoAccess, PageHeader, Pagination } from "@/src/components/layouts";
import { ButtonLink, Card, Icon, SegmentedControl, StatusBadge, Tabs, stretchedLink } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { formatDate, formatDateRange, formatLocalTime, formatMoney } from "@/src/lib/format";
import {
  emptyCopy, flightRows, GROUPS, hotelRows, MAX_LIMIT, mergeRows, PAGE_SIZE, plural, TYPES, viewHref,
  type FlightItem, type HotelItem, type Row, type View,
} from "./bookings";
import styles from "./Bookings.module.css";

type Page<T> = { items: T[]; page: number; limit: number; total: number };
type Result = { key: string } & ({ rows: Row[]; total: number; error?: never } | { error: ApiError; rows?: never; total?: never });

const toError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong."));

/** One page of rows. A single kind pages on the server; "all" merges both lists and pages here. */
async function load({ group, type, page }: View): Promise<{ rows: Row[]; total: number }> {
  if (type === "flight") {
    const r = await api<Page<FlightItem>>("/flight-bookings", { query: { group, page, limit: PAGE_SIZE } });
    return { rows: flightRows(r.items, group), total: r.total };
  }
  if (type === "hotel") {
    const r = await api<Page<HotelItem>>("/hotel-bookings", { query: { group, page, limit: PAGE_SIZE } });
    return { rows: hotelRows(r.items, group), total: r.total };
  }
  // Both lists come sorted like mergeRows, so the first page × PAGE_SIZE of each, merged, are exactly
  // the first page × PAGE_SIZE of all of them.
  const upTo = page * PAGE_SIZE;
  const [flights, hotels] = await Promise.all([firstOf<FlightItem>("/flight-bookings", group, upTo), firstOf<HotelItem>("/hotel-bookings", group, upTo)]);
  const all = mergeRows([...flightRows(flights.items, group), ...hotelRows(hotels.items, group)], group);
  return { rows: all.slice((page - 1) * PAGE_SIZE, upTo), total: flights.total + hotels.total };
}

/** The first `n` items of one list in the API's order, fetched MAX_LIMIT at a time (the API's cap). */
async function firstOf<T>(path: string, group: View["group"], n: number): Promise<{ items: T[]; total: number }> {
  const limit = Math.min(n, MAX_LIMIT);
  const items: T[] = [];
  let total = Infinity;
  for (let page = 1; items.length < Math.min(n, total); page++) {
    const r = await api<Page<T>>(path, { query: { group, page, limit } });
    items.push(...r.items);
    total = r.total;
    if (r.items.length < limit) break;
  }
  return { items: items.slice(0, n), total: total === Infinity ? 0 : total };
}

/** C-12 · My bookings (FLT-25, HTL-20). The tab, type filter and page live in the URL. */
export function MyBookings({ view }: { view: View }) {
  const router = useRouter();
  const key = viewHref(view);
  const [result, setResult] = useState<Result | null>(null);
  const [version, setVersion] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const focusList = useRef(false); // the pager unmounts while the next page loads, so focus moves to the list

  useEffect(() => {
    let live = true; // a newer tab, filter or reload makes this answer stale
    load(view)
      .then((data) => {
        if (!live) return;
        const last = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
        if (view.page > last) return router.replace(viewHref({ ...view, page: last }));
        setResult({ key, ...data });
      })
      .catch((err: unknown) => {
        if (!live) return;
        const error = toError(err);
        if (error.code === "UNAUTHENTICATED") return router.replace(`/sign-in?next=${encodeURIComponent(key)}`);
        if (error.code !== "SESSION_EXPIRED") setResult({ key, error });
      });
    return () => { live = false; };
    // `view` is rebuilt every render; `key` names it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version, router]);

  const go = (next: Partial<View>) => router.push(viewHref({ ...view, page: 1, ...next }));
  const shown = result?.key === key ? result : null;

  useEffect(() => {
    if (!shown || !focusList.current) return;
    focusList.current = false;
    contentRef.current?.focus();
  }, [shown]);

  let body;
  if (shown?.error?.status === 403) return <NoAccess title="Bookings are for traveler accounts" description="Moderators manage reservations from the manage area." />;
  if (!shown) body = <LoadingState label="Loading your bookings" />;
  else if (shown.error) body = <ErrorState title="We couldn't load your bookings" onRetry={() => { setResult(null); setVersion((v) => v + 1); }} />;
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
        footer={shown && !shown.error && shown.total > PAGE_SIZE ? <Pagination page={view.page} pageSize={PAGE_SIZE} total={shown.total} onPageChange={(page) => { focusList.current = true; router.push(viewHref({ ...view, page })); }} /> : undefined}
      >
        <div ref={contentRef} tabIndex={-1} className={styles.content} aria-busy={!shown || undefined}>{body}</div>
      </CollectionLayout>
    </div>
  );
}

function BookingRow({ row }: { row: Row }) {
  const ref = row.item.bookingReference;
  let href: string, icon: "plane" | "hotel", title: string, dates: string, detail: string;
  if (row.kind === "flight") {
    const { segments, passengers } = row.item;
    const out = segments[0].flight;
    const round = row.item.tripType === "ROUND_TRIP";
    href = `/bookings/flight/${row.item.id}`;
    icon = "plane";
    title = `${out.originAirportId} ${round ? "⇄" : "→"} ${out.destinationAirportId}`;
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

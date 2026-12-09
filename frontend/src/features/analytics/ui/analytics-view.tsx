"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { EmptyState } from "@/src/components/brand";
import { DataTable, PageHeader, Pagination, type Column } from "@/src/components/layouts";
import { Alert, Badge, Button, Card } from "@/src/components/ui";
import { formatDate, formatMoney } from "@/src/lib/format";
import {
  ANALYTICS_PAGE_SIZE,
  barWidth,
  buildAnalyticsHref,
  expiredOf,
  hasAnalyticsFilters,
  percentOf,
  periodPhrase,
  type AnalyticsQuery,
  type AnalyticsResponse,
  type ProviderAnalytics,
} from "../domain/analytics.rules";
import { AnalyticsFilters } from "./analytics-filters";
import styles from "./analytics-view.module.css";

const count = (n: number) => n.toLocaleString("en");
const bookings = (n: number) => `${count(n)} ${n === 1 ? "booking" : "bookings"}`;

export type AnalyticsViewProps = {
  query: AnalyticsQuery;
  /** null when the request failed: filters stay, the results region shows an error. */
  data: AnalyticsResponse | null;
  /** Today in Cairo, "YYYY-MM-DD": the latest date the period can start. */
  today: string;
};

/** M-02 · Analytics (BON-01). Filters live in the URL; the server page loads the figures. */
export function AnalyticsView({ query, data, today }: AnalyticsViewProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const retried = useRef(false);
  const go = (next: AnalyticsQuery) => startTransition(() => router.push(buildAnalyticsHref(next), { scroll: false }));
  const chosen = query.providerId ? data?.items.find((p) => p.providerId === query.providerId) : undefined;

  // After a successful Try again the Alert (and its button) is gone: land on the figures instead of <body>.
  useEffect(() => {
    if (data && retried.current) {
      retried.current = false;
      document.getElementById("totals-title")?.focus();
    }
  }, [data]);

  return (
    <div className={styles.page}>
      <PageHeader
        density="compact"
        title="Analytics"
        // formatDate, not formatRange: the server and the browser format it the same (no hydration mismatch).
        meta={<>Bookings and revenue {periodPhrase(query, formatDate)}. A booking counts on the day it was paid, or the day it was made if it never was (UTC days).</>}
      />

      <AnalyticsFilters
        query={query}
        chosenProvider={query.providerId ? { id: query.providerId, name: chosen?.providerName ?? "Chosen provider" } : null}
        today={today}
        onApply={go}
      />

      {/* Announces each new set of figures to screen readers; the visible page says the same. */}
      <p role="status" className="dg-sr-only">
        {pending ? "Loading figures…" : data ? `${bookings(data.summary.totalBookings)} across ${count(data.total)} providers.` : ""}
      </p>

      {data ? (
        <div className={pending ? `${styles.results} ${styles.pending}` : styles.results} aria-busy={pending || undefined}>
          <Results query={query} data={data} onPage={(page) => go({ ...query, page })} onClear={() => go({ from: query.from, to: query.to, page: 1 })} />
        </div>
      ) : (
        <Alert
          tone="danger"
          title="We couldn't load analytics."
          action={
            <Button
              variant="secondary"
              loading={pending}
              onClick={() => {
                retried.current = true;
                startTransition(() => router.refresh());
              }}
            >
              Try again
            </Button>
          }
        >
          Doomigo didn&apos;t answer. Your filters are kept; try again in a moment.
        </Alert>
      )}
    </div>
  );
}

function Results({ query, data, onPage, onClear }: { query: AnalyticsQuery; data: AnalyticsResponse; onPage: (page: number) => void; onClear: () => void }) {
  const s = data.summary;
  const totalRevenue = s.totalRevenue.totalMinor;
  const expired = expiredOf(s);
  const what = query.type === "AIRLINE" ? "Flights" : query.type === "HOTEL" ? "Hotel stays" : "Flights and hotels";
  const num = (n: number) => <span className={styles.num}>{count(n)}</span>;

  const columns: Column<ProviderAnalytics>[] = [
    { id: "provider", header: "Provider", primary: true, cell: (p) => <span className={styles.name}>{p.providerName}</span> },
    { id: "type", header: "Type", width: "112px", cell: (p) => <Badge icon={p.providerType === "AIRLINE" ? "plane" : "hotel"}>{p.providerType === "AIRLINE" ? "Airline" : "Hotel"}</Badge> },
    { id: "bookings", header: "Bookings", align: "end", width: "96px", cell: (p) => num(p.totalBookings) },
    { id: "paid", header: "Paid", align: "end", width: "72px", cell: (p) => num(p.paidBookings) },
    { id: "pending", header: "Pending", align: "end", width: "84px", cell: (p) => num(p.pendingBookings) },
    { id: "cancelled", header: "Cancelled", align: "end", width: "96px", cell: (p) => num(p.cancelledBookings) },
    { id: "expired", header: "Expired", align: "end", width: "84px", cell: (p) => num(expiredOf(p)) },
    {
      id: "revenue",
      header: "Revenue kept",
      width: "300px",
      cell: (p) => (
        <span className={styles.revenue}>
          {/* Decorative: the amount beside it is the value. The bar is this provider's share of all revenue kept. */}
          <span className={styles.revenueTrack} aria-hidden="true">
            <span className={styles.revenueBar} style={{ width: `${barWidth(p.revenue.totalMinor, totalRevenue)}%` }} />
          </span>
          <span className={styles.amount}>{formatMoney(p.revenue.totalMinor, p.revenue.currency)}</span>
        </span>
      ),
    },
  ];

  return (
    <>
      <section aria-labelledby="totals-title" className={styles.section}>
        <h2 id="totals-title" tabIndex={-1} className="dg-sr-only">Totals for the period</h2>
        <div className={styles.tiles}>
          <Tile label="Revenue kept" value={formatMoney(totalRevenue, s.totalRevenue.currency)} note="Paid totals minus refunds" />
          <Tile label="Bookings" value={count(s.totalBookings)} note={expired ? `${what} · includes ${count(expired)} expired` : what} />
          <Tile label="Paid" value={count(s.paidBookings)} note={`${percentOf(s.paidBookings, s.totalBookings)}% · confirmed or completed`} />
          <Tile label="Pending payment" value={count(s.pendingBookings)} note={`${percentOf(s.pendingBookings, s.totalBookings)}% · booked, not paid yet`} />
          <Tile label="Cancelled" value={count(s.cancelledBookings)} note={`${percentOf(s.cancelledBookings, s.totalBookings)}% of bookings`} />
        </div>
      </section>

      <section aria-labelledby="outcome-title" className={styles.section}>
        <h2 id="outcome-title" className={styles.sectionTitle}>Where bookings ended up</h2>
        <Outcomes summary={s} expired={expired} />
      </section>

      <section aria-labelledby="providers-title" className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 id="providers-title" className={styles.sectionTitle}>By provider</h2>
          <p className={styles.sectionNote}>
            Sorted by revenue kept; bars show each provider&apos;s share of it. Providers with no bookings show zeros. A round trip on
            two airlines counts under both, so rows can add up to more than the totals.
          </p>
        </div>
        <div className={styles.providers}>
          <DataTable
            caption="Bookings and revenue kept by provider"
            columns={columns}
            rows={data.items}
            getRowId={(p) => p.providerId}
            empty={
              <EmptyState
                compact
                icon="search"
                title="No providers match these filters"
                description="Deactivated providers only appear when they had bookings in the period."
                actions={hasAnalyticsFilters(query) ? <Button variant="secondary" onClick={onClear}>Clear filters</Button> : undefined}
              />
            }
          />
        </div>
        {data.total > 0 ? <Pagination page={query.page} pageSize={ANALYTICS_PAGE_SIZE} total={data.total} onPageChange={onPage} size="md" /> : null}
      </section>
    </>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <Card className={styles.tile}>
      <span className={styles.tileLabel}>{label}</span>
      <span className={styles.tileValue}>{value}</span>
      <span className={styles.tileNote}>{note}</span>
    </Card>
  );
}

/** Paid · pending · cancelled · expired as one bar. Each part has a fill or pattern plus a word in the legend (WCAG 1.4.1). */
function Outcomes({ summary: s, expired }: { summary: AnalyticsResponse["summary"]; expired: number }) {
  if (s.totalBookings === 0) return <p className={styles.sectionNote}>No bookings in this period.</p>;
  const parts = [
    { key: "paid", label: "Paid", n: s.paidBookings, className: styles.paid },
    { key: "pending", label: "Pending payment", n: s.pendingBookings, className: styles.pendingPart },
    { key: "cancelled", label: "Cancelled", n: s.cancelledBookings, className: styles.cancelled },
    ...(expired ? [{ key: "expired", label: "Hold expired", n: expired, className: styles.expired }] : []),
  ];
  const summaryText = `Of ${bookings(s.totalBookings)}: ${parts.map((p) => `${count(p.n)} ${p.label.toLowerCase()}`).join(", ")}`;

  return (
    <div className={styles.outcomes}>
      <div className={styles.stack} role="img" aria-label={summaryText}>
        {parts.map((p) => (p.n ? <span key={p.key} className={p.className} style={{ width: `${(p.n / s.totalBookings) * 100}%` }} /> : null))}
      </div>
      <ul className={styles.legend}>
        {parts.map((p) => (
          <li key={p.key}>
            <span className={`${styles.swatch} ${p.className}`} aria-hidden="true" />
            {p.label} <strong className={styles.num}>{count(p.n)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

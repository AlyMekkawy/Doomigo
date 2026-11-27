import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyState } from "@/src/components/brand";
import { PageHeader } from "@/src/components/layouts";
import { Alert, ButtonLink, Card, Icon, StatusBadge, type IconName } from "@/src/components/ui";
import { formatDate, formatDateRange, formatLocalTime, formatMoney } from "@/src/lib/format";
import type { BookingStatus } from "@/src/lib/status";
import styles from "./overview.module.css";

/* M-01 · Overview views. Pure: page.tsx loads the data; these only render it. A section whose
   request failed gets `null` and shows its own error, so one failure never blanks the page. */

export type Money = { totalMinor: number; currency: string };

export type AdminSummary = { totalBookings: number; paidBookings: number; pendingBookings: number; cancelledBookings: number; totalRevenue: Money };

export type AdminBooking = {
  id: string;
  type: "FLIGHT" | "HOTEL";
  reference: string | null;
  user: { name: string };
  providers: { name: string }[];
  travelStart: string;
  travelEnd: string;
  travelStartLocal?: string;
  amount: Money;
  status: BookingStatus;
  bookedAt: string;
};

export type AdminOverviewData = {
  from: string;
  to: string;
  summary: AdminSummary | null;
  openReports: number | null;
  inactiveProviders: number | null;
  bookings: AdminBooking[] | null;
};

/** A section's request failed: say which, keep the rest of the page, offer a reload. */
function SectionError({ what }: { what: string }) {
  return <Alert tone="danger" title={`We couldn't load ${what}.`} action={<Link href="/manage">Try again</Link>}>The rest of the overview is up to date.</Alert>;
}

/** A wide table that turns into stacked rows on phones; focusable so keyboards can scroll it when wide. */
function TableBox({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.tableBox} role="region" aria-label={label} tabIndex={0}>
      <table className={styles.table}>{children}</table>
    </div>
  );
}

export function AdminOverviewView({ from, to, summary: s, openReports, inactiveProviders, bookings }: AdminOverviewData) {
  return (
    <div className={styles.page}>
      <PageHeader
        density="compact"
        title="Overview"
        meta={<>Last 30 days · {formatDateRange(from, to)}</>}
        actions={<ButtonLink href="/manage/analytics" variant="secondary">Open full analytics</ButtonLink>}
      />

      <section aria-labelledby="attention-title" className={styles.section}>
        <h2 id="attention-title" className={styles.sectionTitle}>Needs attention</h2>
        <div className={styles.attention}>
          {openReports === null ? (
            <SectionError what="open reports" />
          ) : (
            <AttentionCard icon="flag" tone={openReports ? "warning" : "neutral"} count={openReports} one="open report" many="open reports" none="No open reports" note="Reported posts, comments, reviews and itineraries" href="/manage/reports" action="Review reports" />
          )}
          {inactiveProviders === null ? (
            <SectionError what="providers" />
          ) : (
            <AttentionCard icon="building" tone="neutral" count={inactiveProviders} one="inactive provider" many="inactive providers" none="Every provider is active" note="Hidden from search and booking" href="/manage/providers" action="View providers" />
          )}
        </div>
      </section>

      <section aria-labelledby="summary-title" className={styles.section}>
        <h2 id="summary-title" className={styles.sectionTitle}>Last 30 days</h2>
        {s ? (
          <div className={styles.figures}>
            <Card className={styles.figure}>
              <span className={styles.tileLabel}>Revenue kept</span>
              <span className={styles.tileValue}>{formatMoney(s.totalRevenue.totalMinor, s.totalRevenue.currency)}</span>
              <span className={styles.tileNote}>Paid bookings minus refunds</span>
            </Card>
            <Card className={styles.figure}>
              <span className={styles.tileLabel}>Bookings</span>
              <span className={styles.tileValue}>{s.totalBookings.toLocaleString("en")}</span>
              <ul className={styles.breakdown}>
                <li><Link href="/manage/bookings">Paid</Link><span>{s.paidBookings.toLocaleString("en")}{s.totalBookings ? ` · ${Math.round((s.paidBookings / s.totalBookings) * 100)}%` : ""}</span></li>
                <li><Link href="/manage/bookings?status=PENDING_PAYMENT">Awaiting payment</Link><span>{s.pendingBookings.toLocaleString("en")}</span></li>
                <li><Link href="/manage/bookings?status=CANCELLED">Cancelled</Link><span>{s.cancelledBookings.toLocaleString("en")}</span></li>
              </ul>
            </Card>
          </div>
        ) : (
          <SectionError what="the 30-day figures" />
        )}
      </section>

      <section aria-labelledby="bookings-title" className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 id="bookings-title" className={styles.sectionTitle}>Newest bookings</h2>
          <Link href="/manage/bookings" className={styles.more}>View all bookings</Link>
        </div>
        {bookings === null ? (
          <SectionError what="the newest bookings" />
        ) : bookings.length ? (
          <TableBox label="Newest bookings">
            <thead>
              <tr><th scope="col">Reference</th><th scope="col">Booked</th><th scope="col">Type</th><th scope="col">Traveler</th><th scope="col">Provider</th><th scope="col">Travel dates</th><th scope="col" className={styles.num}>Total</th><th scope="col">Status</th></tr>
            </thead>
            <tbody>
              {bookings.map((b) => (
                <tr key={b.id}>
                  <td data-label="Reference">{b.reference ? <span className={styles.mono}>{b.reference}</span> : <span className={styles.muted}>Not confirmed</span>}</td>
                  <td data-label="Booked" className={styles.nowrap}>{formatDate(b.bookedAt, "Africa/Cairo")}</td>
                  <td data-label="Type">{b.type === "FLIGHT" ? "Flight" : "Hotel"}</td>
                  <td data-label="Traveler">{b.user.name}</td>
                  <td data-label="Provider">{b.providers.map((p) => p.name).join(", ")}</td>
                  <td data-label="Travel dates" className={styles.nowrap}>
                    {b.type === "FLIGHT" && b.travelStartLocal ? formatDate(b.travelStartLocal) : formatDateRange(b.travelStart.slice(0, 10), b.travelEnd.slice(0, 10))}
                  </td>
                  <td data-label="Total" className={styles.num}>{formatMoney(b.amount.totalMinor, b.amount.currency)}</td>
                  <td data-label="Status"><StatusBadge kind="booking" status={b.status} /></td>
                </tr>
              ))}
            </tbody>
          </TableBox>
        ) : (
          <EmptyState compact icon="ticket" title="No bookings yet" description="New flight and hotel bookings will show up here." />
        )}
      </section>
    </div>
  );
}

function AttentionCard(p: { icon: IconName; tone: "warning" | "neutral"; count: number; one: string; many: string; none: string; note: string; href: string; action: string }) {
  return (
    <Card className={styles.attentionCard}>
      <span className={`${styles.attentionIcon} ${p.tone === "warning" ? styles.warn : ""}`} aria-hidden="true"><Icon name={p.icon} size={20} /></span>
      <p className={styles.attentionText}>
        <strong>{p.count ? `${p.count.toLocaleString("en")} ${p.count === 1 ? p.one : p.many}` : p.none}</strong>
        <span>{p.note}</span>
      </p>
      <ButtonLink href={p.href} variant="secondary" size="sm">{p.action}</ButtonLink>
    </Card>
  );
}

function QuickLinks({ links }: { links: { href: string; icon: IconName; title: string; note: string }[] }) {
  return (
    <nav aria-label="Quick actions">
      <ul className={styles.quick}>
        {links.map((l) => (
          <li key={l.href}>
            <Link href={l.href} className={styles.quickLink}>
              <span className={styles.attentionIcon} aria-hidden="true"><Icon name={l.icon} size={20} /></span>
              <span className={styles.attentionText}><strong>{l.title}</strong><span>{l.note}</span></span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export type Reservation = {
  id: string;
  bookingReference: string | null;
  guest: { name: string | null };
  guestCount: number;
  rooms: { roomType: string }[];
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
};

export function HotelOverviewView({ reservations, total }: { reservations: Reservation[] | null; total: number }) {
  return (
    <div className={styles.page}>
      <PageHeader density="compact" title="Overview" meta="Confirmed stays for the next 14 days" />
      <QuickLinks
        links={[
          { href: "/manage/rooms", icon: "calendar", title: "Rooms & availability", note: "Block dates or change prices" },
          { href: "/manage/reservations", icon: "ticket", title: "All reservations", note: "Past, upcoming and cancelled" },
          { href: "/manage/reviews", icon: "star", title: "Guest reviews", note: "Read and reply" },
        ]}
      />
      <section aria-labelledby="upcoming-title" className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 id="upcoming-title" className={styles.sectionTitle}>Upcoming reservations</h2>
          {reservations && total > reservations.length ? <Link href="/manage/reservations" className={styles.more}>View all {total}</Link> : null}
        </div>
        {reservations === null ? (
          <SectionError what="upcoming reservations" />
        ) : reservations.length ? (
          <TableBox label="Upcoming reservations">
            <thead>
              <tr><th scope="col">Guest</th><th scope="col">Room</th><th scope="col">Check-in</th><th scope="col">Check-out</th><th scope="col" className={styles.num}>Nights</th><th scope="col" className={styles.num}>Guests</th><th scope="col">Reference</th></tr>
            </thead>
            <tbody>
              {reservations.map((r) => (
                <tr key={r.id}>
                  <td data-label="Guest">{r.guest.name ?? <span className={styles.muted}>Deleted user</span>}</td>
                  <td data-label="Room">{r.rooms.map((x) => x.roomType).join(", ")}</td>
                  <td data-label="Check-in" className={styles.nowrap}>{formatDate(r.checkInDate)}</td>
                  <td data-label="Check-out" className={styles.nowrap}>{formatDate(r.checkOutDate)}</td>
                  <td data-label="Nights" className={styles.num}>{r.nightCount}</td>
                  <td data-label="Guests" className={styles.num}>{r.guestCount}</td>
                  <td data-label="Reference">{r.bookingReference ? <span className={styles.mono}>{r.bookingReference}</span> : "—"}</td>
                </tr>
              ))}
            </tbody>
          </TableBox>
        ) : (
          <EmptyState
            compact
            icon="calendar"
            title="No arrivals in the next 14 days"
            description="New reservations show up here as soon as guests confirm them. Check that your rooms have open dates."
            actions={<ButtonLink href="/manage/rooms" variant="secondary">Open the availability calendar</ButtonLink>}
          />
        )}
      </section>
    </div>
  );
}

export type Flight = { id: string; flightNumber: string; originAirportId: string; destinationAirportId: string; departureLocal: string; arrivalLocal: string };

export function AirlineOverviewView({ next, scheduledTotal }: { next: Flight[] | null; scheduledTotal: number }) {
  return (
    <div className={styles.page}>
      <PageHeader density="compact" title="Overview" meta={next ? `${scheduledTotal.toLocaleString("en")} scheduled ${scheduledTotal === 1 ? "flight" : "flights"}` : undefined} />
      <QuickLinks
        links={[
          { href: "/manage/flights", icon: "plane", title: "Flights", note: "Schedules, cabins and fares" },
          { href: "/manage/policies", icon: "file", title: "Policies", note: "Baggage and cancellation" },
          { href: "/manage/profile", icon: "settings", title: "Airline profile", note: "Name, description and logo" },
        ]}
      />
      <section aria-labelledby="next-title" className={styles.section}>
        <div className={styles.sectionHead}>
          <h2 id="next-title" className={styles.sectionTitle}>Next departures</h2>
          <Link href="/manage/flights" className={styles.more}>View all flights</Link>
        </div>
        {next === null ? (
          <SectionError what="upcoming flights" />
        ) : next.length ? (
          <TableBox label="Next departures">
            <thead>
              <tr><th scope="col">Flight</th><th scope="col">Route</th><th scope="col">Departs (local)</th><th scope="col">Arrives (local)</th><th scope="col"><span className="dg-sr-only">Actions</span></th></tr>
            </thead>
            <tbody>
              {next.map((f) => (
                <tr key={f.id}>
                  <td data-label="Flight"><span className={styles.mono}>{f.flightNumber}</span></td>
                  <td data-label="Route"><span className={styles.mono}>{f.originAirportId}</span> to <span className={styles.mono}>{f.destinationAirportId}</span></td>
                  <td data-label="Departs" className={styles.nowrap}>{formatDate(f.departureLocal)} · {formatLocalTime(f.departureLocal)}</td>
                  <td data-label="Arrives" className={styles.nowrap}>{formatLocalTime(f.arrivalLocal)}</td>
                  <td data-label=""><Link href={`/manage/flights/${f.id}/bookings`}>Passengers<span className="dg-sr-only"> on {f.flightNumber}</span></Link></td>
                </tr>
              ))}
            </tbody>
          </TableBox>
        ) : (
          <EmptyState
            compact
            icon="plane"
            title="No upcoming flights"
            description="Scheduled flights show up here. Create one to open it for booking."
            actions={<ButtonLink href="/manage/flights/new" variant="secondary">Create a flight</ButtonLink>}
          />
        )}
      </section>
    </div>
  );
}

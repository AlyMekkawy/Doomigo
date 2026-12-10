import type { Metadata } from "next";
import { NoAccess, PageHeader } from "@/src/components/layouts";
import { Alert } from "@/src/components/ui";
import { serverApi } from "@/src/lib/api.server";
import { requireRole } from "@/src/lib/session.server";
import { AdminOverviewView, AirlineOverviewView, HotelOverviewView, type AdminBooking, type AdminSummary, type Flight, type Reservation } from "./OverviewViews";
import styles from "./overview.module.css";

export const metadata: Metadata = { title: "Overview | Doomigo staff" };

type Paged<T> = { items: T[]; total: number };

/** "YYYY-MM-DD" in Cairo, the platform's home time zone, so the windows match the staff's own day. */
const cairoDate = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

/** A settled request's value, or null so its section shows its own error (GEN-16: partial states). */
const valueOf = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === "fulfilled" ? r.value : null);

/** M-01 · Overview, the staff home page. Admins see what needs them, then the last 30 days; moderators their own upcoming work. */
export default async function OverviewPage() {
  const user = await requireRole(["ADMIN", "HOTEL_MODERATOR", "AIRLINE_MODERATOR"], "/manage");
  if (!user) return <NoAccess />;

  if (user.role === "ADMIN") {
    const from = cairoDate(-29);
    const to = cairoDate();
    const [analytics, reports, inactive, bookings] = await Promise.allSettled([
      serverApi<{ summary: AdminSummary }>("/admin/analytics", { query: { from, to, limit: 1 } }),
      serverApi<Paged<unknown>>("/admin/reports", { query: { status: "OPEN", limit: 1 } }),
      serverApi<Paged<unknown>>("/admin/providers", { query: { status: "INACTIVE", limit: 1 } }),
      serverApi<Paged<AdminBooking>>("/admin/bookings", { query: { limit: 5 } }),
    ]);
    return (
      <AdminOverviewView
        from={from}
        to={to}
        summary={valueOf(analytics)?.summary ?? null}
        openReports={valueOf(reports)?.total ?? null}
        inactiveProviders={valueOf(inactive)?.total ?? null}
        bookings={valueOf(bookings)?.items ?? null}
      />
    );
  }

  if (!user.provider) {
    return (
      <div className={styles.page}>
        <PageHeader density="compact" title="Overview" />
        <Alert tone="warning" title="Your account isn't linked to a hotel or airline yet.">Ask an admin to link it, then sign in again.</Alert>
      </div>
    );
  }

  if (user.role === "HOTEL_MODERATOR") {
    const [res] = await Promise.allSettled([
      serverApi<Paged<Reservation>>(`/hotels/${user.provider.id}/reservations`, { query: { status: "CONFIRMED", from: cairoDate(), to: cairoDate(14), limit: 10 } }),
    ]);
    const data = valueOf(res);
    return <HotelOverviewView reservations={data?.items ?? null} total={data?.total ?? 0} />;
  }

  // shortcut: the API lists scheduled flights farthest-first, so take up to 100 and keep the soonest 5;
  // add a sort parameter to GET /airlines/:id/flights if an airline ever schedules more than 100 ahead.
  const [flights] = await Promise.allSettled([
    serverApi<Paged<Flight>>(`/airlines/${user.provider.id}/flights`, { query: { status: "SCHEDULED", limit: 100 } }),
  ]);
  const data = valueOf(flights);
  return <AirlineOverviewView next={data ? data.items.slice(-5).reverse() : null} scheduledTotal={data?.total ?? 0} />;
}

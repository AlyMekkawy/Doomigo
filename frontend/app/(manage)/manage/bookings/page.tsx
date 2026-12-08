import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import {
  buildAdminBookingsHref,
  normalizeAdminBookingsQuery,
} from "@/src/features/admin-bookings/domain/admin-booking.rules";
import { AdminBookingsView } from "@/src/features/admin-bookings/ui/admin-bookings-view";
import { requireRole } from "@/src/lib/session.server";

export const metadata: Metadata = { title: "All bookings | Doomigo" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** M-05 · Admins see and filter every flight and hotel booking, read only (ACC-17). */
export default async function ManageBookingsPage({ searchParams }: { searchParams: SearchParams }) {
  const query = normalizeAdminBookingsQuery(await searchParams);
  const user = await requireRole(["ADMIN"], buildAdminBookingsHref(query));
  if (!user) {
    return <NoAccess description="Only administrators can see every booking." homeHref="/manage" />;
  }
  return <AdminBookingsView query={query} />;
}

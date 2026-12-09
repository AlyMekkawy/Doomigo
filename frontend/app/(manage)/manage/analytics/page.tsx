import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NoAccess } from "@/src/components/layouts";
import {
  ANALYTICS_PAGE_SIZE,
  buildAnalyticsHref,
  cairoDate,
  normalizeAnalyticsQuery,
  type AnalyticsResponse,
} from "@/src/features/analytics/domain/analytics.rules";
import { AnalyticsView } from "@/src/features/analytics/ui/analytics-view";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { requireRole } from "@/src/lib/session.server";

export const metadata: Metadata = { title: "Analytics | Doomigo staff" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const NO_ACCESS = "Only administrators can see bookings and revenue across providers.";

/** M-02 · Admins see bookings and revenue kept per provider over a chosen period (BON-01). */
export default async function AnalyticsPage({ searchParams }: { searchParams: SearchParams }) {
  const query = normalizeAnalyticsQuery(await searchParams);
  const user = await requireRole(["ADMIN"], buildAnalyticsHref(query));
  if (!user) return <NoAccess description={NO_ACCESS} homeHref="/manage" />;

  let data: AnalyticsResponse | null = null;
  try {
    data = await serverApi<AnalyticsResponse>("/admin/analytics", {
      query: { ...query, limit: ANALYTICS_PAGE_SIZE },
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) return <NoAccess description={NO_ACCESS} homeHref="/manage" />;
    // Any other failure keeps the filters on screen with a retry (GEN-16), so it isn't rethrown.
  }

  // A page past the end (old link, fewer providers now) goes to the last real page.
  const last = data ? Math.max(1, Math.ceil(data.total / ANALYTICS_PAGE_SIZE)) : 1;
  if (data && query.page > last) redirect(buildAnalyticsHref({ ...query, page: last }));

  return <AnalyticsView query={query} data={data} today={cairoDate()} />;
}

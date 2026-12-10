import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import {
  buildContentReportsHref,
  normalizeContentReportsQuery,
} from "@/src/features/content-reports/domain/content-report.rules";
import { ContentReportsView } from "@/src/features/content-reports/ui/content-reports-view";
import { requireRole } from "@/src/lib/session.server";

export const metadata: Metadata = {
  title: "Content reports | Doomigo",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** M-07 · Admins review reported content and resolve each report (GEN-09, GEN-10). */
export default async function ManageReportsPage({ searchParams }: { searchParams: SearchParams }) {
  const query = normalizeContentReportsQuery(await searchParams);
  const user = await requireRole(["ADMIN"], buildContentReportsHref(query));
  if (!user) {
    return <NoAccess description="Only administrators can review content reports." homeHref="/manage" />;
  }
  return <ContentReportsView query={query} />;
}

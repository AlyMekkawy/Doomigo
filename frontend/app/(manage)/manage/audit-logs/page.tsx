import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import {
  buildAuditLogsHref,
  normalizeAuditLogsQuery,
} from "@/src/features/audit-logs/domain/audit-log.rules";
import { AuditLogsView } from "@/src/features/audit-logs/ui/audit-logs-view";
import { requireRole } from "@/src/lib/session.server";

export const metadata: Metadata = {
  title: "Audit logs | Doomigo",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** M-08 · Admin audit logs viewer (GEN-07, GEN-05). */
export default async function ManageAuditLogsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const query = normalizeAuditLogsQuery(await searchParams);
  const user = await requireRole(["ADMIN"], buildAuditLogsHref(query));
  if (!user) {
    return (
      <NoAccess
        description="Only administrators can view the platform audit log."
        homeHref="/manage"
      />
    );
  }

  return <AuditLogsView query={query} />;
}

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NoAccess } from "@/src/components/layouts";
import { createListAuditLogsUseCase } from "@/src/features/audit-logs/application/list-audit-logs.use-case";
import {
  ForbiddenAuditError,
  UnauthorizedAuditError,
} from "@/src/features/audit-logs/infrastructure/audit-log.errors";
import { createAuditLogsHttpGateway } from "@/src/features/audit-logs/infrastructure/audit-log.http-gateway";
import { AuditLogsView } from "@/src/features/audit-logs/ui/audit-logs-view";
import { serverApi } from "@/src/lib/api.server";
import { requireRole } from "@/src/lib/session.server";

export const dynamic = "force-dynamic";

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
  const user = await requireRole(["ADMIN"], "/manage/audit-logs");
  if (!user) {
    return (
      <NoAccess
        description="Only administrators can view the platform audit log."
        homeHref="/manage"
      />
    );
  }

  const rawParams = await searchParams;
  const listAuditLogs = createListAuditLogsUseCase(
    createAuditLogsHttpGateway(serverApi),
  );

  let result: Awaited<ReturnType<typeof listAuditLogs>>;
  try {
    result = await listAuditLogs(rawParams);
  } catch (err) {
    if (err instanceof UnauthorizedAuditError) {
      redirect("/sign-in?reason=expired&next=%2Fmanage%2Faudit-logs");
    }
    if (err instanceof ForbiddenAuditError) {
      return (
        <NoAccess
          description={err.message}
          homeHref="/manage"
        />
      );
    }
    throw err;
  }

  return <AuditLogsView initialData={result} initialQuery={result.query} />;
}

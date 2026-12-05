import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { buildProvidersHref, normalizeProvidersQuery } from "@/src/features/providers/domain/provider.rules";
import { ProvidersView } from "@/src/features/providers/ui/providers-view";
import { requireRole } from "@/src/lib/session.server";

export const metadata: Metadata = { title: "Providers | Doomigo" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** M-06 · Admins list hotels and airlines and deactivate or reactivate them (ACC-15). */
export default async function ManageProvidersPage({ searchParams }: { searchParams: SearchParams }) {
  const query = normalizeProvidersQuery(await searchParams);
  const user = await requireRole(["ADMIN"], buildProvidersHref(query));
  if (!user) {
    return <NoAccess description="Only administrators can manage hotels and airlines." homeHref="/manage" />;
  }
  return <ProvidersView query={query} />;
}

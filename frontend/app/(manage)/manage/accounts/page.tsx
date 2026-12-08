import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { buildAccountsHref, normalizeAccountsQuery } from "@/src/features/accounts/domain/account.rules";
import { AccountsView } from "@/src/features/accounts/ui/accounts-view";
import { requireRole } from "@/src/lib/session.server";

export const metadata: Metadata = { title: "Accounts | Doomigo" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** M-03 · Admins search accounts and suspend, reactivate or reset passwords (ACC-14/15/16, ACC-07a). */
export default async function ManageAccountsPage({ searchParams }: { searchParams: SearchParams }) {
  const query = normalizeAccountsQuery(await searchParams);
  const user = await requireRole(["ADMIN"], buildAccountsHref(query));
  if (!user) {
    return <NoAccess description="Only administrators can manage accounts." homeHref="/manage" />;
  }
  return <AccountsView query={query} />;
}

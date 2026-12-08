import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { normalizeProviderType } from "@/src/features/new-provider/domain/provider.rules";
import { NewProviderForm } from "@/src/features/new-provider/ui/new-provider-form";
import { requireRole } from "@/src/lib/session.server";

export const metadata: Metadata = { title: "New provider | Doomigo" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** M-06 · Admins add a hotel (HTL-01) or an airline (FLT-01). `?type=airline` opens the airline form. */
export default async function NewProviderPage({ searchParams }: { searchParams: SearchParams }) {
  const type = normalizeProviderType((await searchParams).type);
  const user = await requireRole(
    ["ADMIN"],
    type === "airline" ? "/manage/providers/new?type=airline" : "/manage/providers/new",
  );
  if (!user) {
    return <NoAccess description="Only administrators can add hotels and airlines." homeHref="/manage" />;
  }
  return <NewProviderForm initialType={type} />;
}

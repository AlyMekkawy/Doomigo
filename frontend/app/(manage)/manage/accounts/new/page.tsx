import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { NewModeratorForm } from "@/src/features/new-moderator/ui/new-moderator-form";
import { requireRole } from "@/src/lib/session.server";

export const metadata: Metadata = { title: "New moderator | Doomigo" };

/** M-04 · Admins create a hotel or airline moderator linked to one provider (ACC-13). */
export default async function NewModeratorPage() {
  const user = await requireRole(["ADMIN"], "/manage/accounts/new");
  if (!user) {
    return <NoAccess description="Only administrators can create moderator accounts." homeHref="/manage" />;
  }
  return <NewModeratorForm />;
}

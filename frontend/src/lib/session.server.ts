import { redirect } from "next/navigation";
import { cache } from "react";
import type { Role } from "@/src/config/navigation";
import { ApiError } from "./api";
import { serverApi } from "./api.server";
import type { SessionUser } from "./auth";

/**
 * F-02 · The signed-in user for Server Components and layouts, or null for guests (401).
 * Cached per request, so a layout and its page share one /auth/me call. Other failures
 * (backend down) throw, so the route's error.tsx shows instead of a false "signed out".
 */
export const getSession = cache(async (): Promise<SessionUser | null> => {
  try {
    return await serverApi<SessionUser>("/auth/me");
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return null;
    throw err;
  }
});

/**
 * F-02 · The per-page access check for Server Component pages. Layouts can't do this alone: Next
 * renders a page even when its layout hides it (see the Next authentication guide), so a page that
 * loads role-restricted data on the server starts with:
 *
 *   const user = await requireRole(["ADMIN"], "/manage/accounts");
 *   if (!user) return <NoAccess />;
 *
 * Guests are sent to sign in and back to `here`; a signed-in user without the role gets null.
 * The backend still enforces every rule; this keeps the page from rendering for the wrong role.
 */
export async function requireRole(roles: Role[], here: string): Promise<SessionUser | null> {
  const user = await getSession();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(here)}`);
  return roles.includes(user.role) ? user : null;
}

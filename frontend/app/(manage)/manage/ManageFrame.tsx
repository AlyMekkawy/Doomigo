"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ManagementShell } from "@/src/components/shells";
import type { ManagementRole } from "@/src/config/navigation";
import { api } from "@/src/lib/api";
import { initials, type SessionUser } from "@/src/lib/auth";
import { useUnreadCount } from "@/src/lib/session";

const StaffContext = createContext<SessionUser | null>(null);

/**
 * The signed-in staff member inside /manage pages: role, and for moderators `provider.id`, the hotel
 * or airline id every provider route needs (/api/hotels/:id/..., /api/airlines/:id/...).
 */
export function useStaff(): SessionUser & { role: ManagementRole } {
  const user = useContext(StaffContext);
  if (!user || user.role === "TRAVELER") throw new Error("useStaff() is only available inside /manage pages");
  return user as SessionUser & { role: ManagementRole };
}

/** F-02/F-03 · Feeds ManagementShell: provider name, sidebar badge counts, unread bell, sign-out. */
export function ManageFrame({ user, children }: { user: SessionUser; children: ReactNode }) {
  const router = useRouter();
  const role = user.role as ManagementRole;
  const unreadCount = useUnreadCount(true);
  const [providerName, setProviderName] = useState<string>();
  const [counts, setCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!user.provider) return;
    const path = user.provider.type === "HOTEL" ? `/hotels/${user.provider.id}` : `/airlines/${user.provider.id}`;
    api<{ name: string }>(path).then((p) => setProviderName(p.name)).catch(() => undefined);
  }, [user.provider]);

  useEffect(() => {
    if (role === "ADMIN") {
      api<{ total: number }>("/admin/reports", { query: { status: "OPEN", limit: 1 } })
        .then((r) => setCounts({ openReports: r.total }))
        .catch(() => undefined);
    }
    // HTL-26: reviews still waiting for the hotel's reply. Counted again on the next full page load.
    if (role === "HOTEL_MODERATOR" && user.provider) {
      api<{ total: number }>(`/hotels/${user.provider.id}/reviews`, { query: { unanswered: true, limit: 1 } })
        .then((r) => setCounts({ unansweredReviews: r.total }))
        .catch(() => undefined);
    }
  }, [role, user.provider]);

  async function signOut() {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/sign-in");
    router.refresh();
  }

  return (
    <StaffContext.Provider value={user}>
      <ManagementShell
        role={role}
        user={{ name: user.name, initials: initials(user.name) }}
        providerName={providerName}
        counts={counts}
        unreadCount={unreadCount}
        onSignOut={signOut}
      >
        {children}
      </ManagementShell>
    </StaffContext.Provider>
  );
}

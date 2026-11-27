"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { SessionUser } from "./auth";

/**
 * Current user from GET /api/auth/me (ACC-19: the session lives only in httpOnly cookies).
 * `user` is undefined while loading and null for guests.
 * shortcut: client-side only and fetched per layout mount; F-02 adds getSession() for Server Components.
 */
export function useSession() {
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    api<SessionUser>("/auth/me")
      .then((u) => live && setUser(u))
      .catch(() => live && setUser(null)); // 401 = guest; a network error also shows the guest header
    return () => {
      live = false;
    };
  }, []);

  const signOut = useCallback(async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined); // logout is idempotent
    setUser(null);
  }, []);

  return { user, signOut };
}

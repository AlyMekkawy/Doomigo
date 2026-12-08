"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { SessionUser } from "./auth";

const SESSION_CHANGED = "doomigo:session-changed";

/** Tells every useSession() to load /auth/me again, e.g. after the user renames themselves (C-17). */
export const refreshSession = () => window.dispatchEvent(new Event(SESSION_CHANGED));

/**
 * F-02 · Current user in Client Components, from GET /api/auth/me (ACC-19: the session lives only
 * in httpOnly cookies). `user` is undefined while loading and null for guests. Server Components
 * use getSession() from session.server.ts.
 */
export function useSession() {
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    const load = () =>
      api<SessionUser>("/auth/me", { noRedirect: true })
        .then((u) => live && setUser(u))
        .catch(() => live && setUser(null)); // 401 = guest; a network error also shows the guest header
    load();
    window.addEventListener(SESSION_CHANGED, load);
    return () => {
      live = false;
      window.removeEventListener(SESSION_CHANGED, load);
    };
  }, []);

  const signOut = useCallback(async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined); // logout is idempotent
    // Tab drafts (e.g. T-01 passenger names and passport numbers) must not outlive the session.
    try {
      for (const key of Object.keys(sessionStorage)) if (key.startsWith("doomigo:")) sessionStorage.removeItem(key);
    } catch {
      // Storage unavailable: nothing was saved there.
    }
    setUser(null);
  }, []);

  return { user, signOut };
}

const UNREAD_CHANGED = "doomigo:unread-changed";

/** Call after marking notifications as read, so the shell's badge fetches the new count. */
export function refreshUnreadCount() {
  window.dispatchEvent(new Event(UNREAD_CHANGED));
}

/**
 * F-02 · Unread notifications for the shells' bell and Inbox tab (GET /api/notifications/unread-count).
 * Pass whether someone is signed in; guests always get 0 and no request is made.
 */
export function useUnreadCount(signedIn: boolean) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    let latest = 0;
    const load = () => {
      const request = ++latest; // an older, slower answer must not overwrite a newer one
      api<{ count: number }>("/notifications/unread-count", { noRedirect: true })
        .then((r) => live && request === latest && setCount(r.count))
        .catch(() => undefined); // the badge is a hint; never block the page on it
    };
    load();
    window.addEventListener(UNREAD_CHANGED, load);
    return () => {
      live = false;
      window.removeEventListener(UNREAD_CHANGED, load);
    };
  }, [signedIn]);

  return signedIn ? count : 0;
}

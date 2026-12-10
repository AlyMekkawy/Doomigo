"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { api } from "./api";
import type { SessionUser } from "./auth";

const SESSION_CHANGED = "doomigo:session-changed";

/** Tells every useSession() to load /auth/me again, e.g. after the user renames themselves (C-17). */
export const refreshSession = () => window.dispatchEvent(new Event(SESSION_CHANGED));

// One store for every useSession() on the page: one /auth/me request at a time instead of one per
// component. The last answer is kept for the tab, so a reload draws the right header at once (static
// pages can't know the user on the server) and /auth/me then confirms or corrects it. It's a hint
// for the header only: the API still decides every access.
type Session = SessionUser | null | undefined;
const HINT = "doomigo:session-user";
const listeners = new Set<() => void>();
let current: Session;
let hinted = false;
let pending: Promise<void> | null = null;

function publish(next: SessionUser | null) {
  current = next;
  try {
    if (next) sessionStorage.setItem(HINT, JSON.stringify(next));
    else sessionStorage.removeItem(HINT);
  } catch {
    // Storage unavailable: reloads wait for /auth/me, as before.
  }
  for (const listener of listeners) listener();
}

function load() {
  pending ??= api<SessionUser>("/auth/me", { noRedirect: true })
    .then(publish, () => publish(null)) // 401 = guest; a network error also shows the guest header
    .finally(() => {
      pending = null;
    });
}

function subscribe(listener: () => void) {
  if (!hinted) {
    hinted = true;
    try {
      const saved = sessionStorage.getItem(HINT);
      if (saved && current === undefined) current = JSON.parse(saved) as SessionUser;
    } catch {
      // A missing or broken hint just means waiting for /auth/me.
    }
  }
  listeners.add(listener);
  window.addEventListener(SESSION_CHANGED, load);
  load(); // each new reader re-checks, as before; parallel readers share the request
  return () => {
    listeners.delete(listener);
    window.removeEventListener(SESSION_CHANGED, load);
  };
}

/**
 * F-02 · Current user in Client Components, from GET /api/auth/me (ACC-19: the session lives only
 * in httpOnly cookies). `user` is undefined while unknown and null for guests. Server Components
 * use getSession() from session.server.ts.
 */
export function useSession() {
  // The server never knows the user here: it renders "unknown", never "signed out".
  const user = useSyncExternalStore(subscribe, () => current, () => undefined);

  const signOut = useCallback(async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined); // logout is idempotent
    // Tab drafts (e.g. T-01 passenger names and passport numbers) must not outlive the session.
    try {
      for (const key of Object.keys(sessionStorage)) if (key.startsWith("doomigo:")) sessionStorage.removeItem(key);
    } catch {
      // Storage unavailable: nothing was saved there.
    }
    publish(null);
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

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { NotificationsInbox, type InboxInitial } from "./NotificationsInbox";

export const metadata: Metadata = { title: "Notifications | Doomigo" };

type Filter = "all" | "unread";

function href(page: number, filter: Filter): string {
  const query = new URLSearchParams();
  if (filter === "unread") query.set("unread", "true");
  if (page > 1) query.set("page", String(page));
  const qs = query.toString();
  return qs ? `/notifications?${qs}` : "/notifications";
}

/** C-16 · Dynamic SSR (docs/RENDERING.md): each user's own inbox, loaded here per request. */
export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { page, unread } = await searchParams;
  const number = typeof page === "string" && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1;
  const filter: Filter = unread === "true" ? "unread" : "all";
  const initial = await load(number, filter);
  if ("data" in initial) {
    // E.g. the last unread item on the last page was read in another tab.
    const last = Math.max(1, Math.ceil(initial.data.total / initial.data.limit));
    if (number > last) redirect(href(last, filter));
  }
  return <NotificationsInbox page={number} filter={filter} initial={initial} />;
}

async function load(page: number, filter: Filter): Promise<InboxInitial> {
  try {
    const [data, { count }] = await Promise.all([
      serverApi<Extract<InboxInitial, { data: unknown }>["data"]>("/notifications", { query: { page, unread: filter === "unread" ? true : undefined } }),
      serverApi<{ count: number }>("/notifications/unread-count"),
    ]);
    return { data, unreadCount: count };
  } catch (err) {
    const e = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
    // Signed out since the page was guarded (proxy.ts): sign in and come back.
    if (e.status === 401) redirect(`/sign-in?next=${encodeURIComponent(href(page, filter))}`);
    return { error: { status: e.status, code: e.code, message: e.message } };
  }
}

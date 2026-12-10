// C-16 · The inbox's URL: travelers read it at /notifications, staff at /manage/notifications.
// Pure, so the server page and the client inbox share it.

export type Filter = "all" | "unread";

export function inboxHref(base: string, page: number, filter: Filter): string {
  const query = new URLSearchParams();
  if (filter === "unread") query.set("unread", "true");
  if (page > 1) query.set("page", String(page));
  const qs = query.toString();
  return qs ? `${base}?${qs}` : base;
}

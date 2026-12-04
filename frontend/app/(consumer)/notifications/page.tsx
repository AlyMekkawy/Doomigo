import type { Metadata } from "next";
import { NotificationsInbox } from "./NotificationsInbox";

export const metadata: Metadata = { title: "Notifications | Doomigo" };

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { page, unread } = await searchParams;
  const number = typeof page === "string" && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1;
  return <NotificationsInbox page={number} filter={unread === "true" ? "unread" : "all"} />;
}

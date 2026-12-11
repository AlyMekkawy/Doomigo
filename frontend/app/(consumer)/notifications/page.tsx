import type { Metadata } from "next";
import { InboxPage } from "./InboxPage";

export const metadata: Metadata = { title: "Notifications | Doomigo" };

/** C-16 · A traveler's notifications (staff read theirs at /manage/notifications). */
export default function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <InboxPage basePath="/notifications" searchParams={searchParams} />;
}

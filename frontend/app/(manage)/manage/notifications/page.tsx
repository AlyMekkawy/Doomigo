import type { Metadata } from "next";
import { InboxPage } from "@/app/(consumer)/notifications/InboxPage";

export const metadata: Metadata = { title: "Notifications | Doomigo" };

/** C-16 for staff: the same inbox, inside the management shell (the manage layout checks the role). */
export default function ManageNotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <InboxPage basePath="/manage/notifications" searchParams={searchParams} />;
}

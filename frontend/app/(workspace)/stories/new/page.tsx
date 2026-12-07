import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/src/lib/session.server";
import { StoryEditor } from "../EditorLoader";

export const metadata: Metadata = { title: "Write a story | Doomigo" };

// W-02 · new story (BLG-01). The (workspace) layout already requires a session.
export default async function NewStoryPage() {
  const user = await getSession();
  if (!user) redirect("/sign-in?next=/stories/new");
  return <StoryEditor userId={user.id} />;
}

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { getSession } from "@/src/lib/session.server";
import { StoryEditor } from "../../EditorLoader";
import type { EditablePost } from "../../StoryEditor";

type Props = { params: Promise<{ id: string }> };

export const metadata: Metadata = { title: "Edit story | Doomigo" };

// W-02 · edit your own story (BLG-04). GET /posts/mine/:id opens drafts and hidden posts too;
// someone else's story (403) and an unknown id (404) both show the not-found page.
export default async function EditStoryPage({ params }: Props) {
  const { id } = await params;
  const user = await getSession();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(`/stories/${id}/edit`)}`);
  let post: EditablePost;
  try {
    post = await serverApi<EditablePost>(`/posts/mine/${encodeURIComponent(id)}`);
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 403)) notFound();
    throw err;
  }
  return <StoryEditor userId={user.id} post={post} />;
}

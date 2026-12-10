"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "./session.server";

const OBJECT_ID = /^[a-f0-9]{24}$/i;

/**
 * Rebuilds a story's cached page (C-09, ISR) after it was edited, published, unpublished or deleted,
 * so the next visitor sees the change instead of waiting for the page's revalidate timer.
 * Server actions are public endpoints: only signed-in users may call it, and only with a real post id.
 */
export async function storyChanged(postId: string): Promise<void> {
  if (!OBJECT_ID.test(postId) || !(await getSession())) return;
  revalidatePath(`/stories/${postId}`);
}

/**
 * Marks every cached story page stale, each rebuilt on its next visit. For moderating a comment: a report
 * only carries the comment's id, and no endpoint says which story it belongs to. Admins only.
 */
export async function allStoriesChanged(): Promise<void> {
  if ((await getSession())?.role !== "ADMIN") return;
  revalidatePath("/stories/[id]", "page");
}

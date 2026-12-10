import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ApiError } from "@/src/lib/api";
import { publicApi } from "@/src/lib/api.server";
import { StoryView, type PostDetail } from "./StoryView";

type Props = { params: Promise<{ id: string }> };

// C-09 renders with ISR (docs/RENDERING.md): each story is built on its first visit as a signed-out
// visitor and shared. storyChanged() (src/lib/revalidate.ts) rebuilds it after an edit or a moderator's
// hide or delete (M-07); the timer is the fallback if that call fails. A hidden story is "not found" here.
export const revalidate = 300;

export function generateStaticParams() {
  return [];
}

// One backend call per render, shared by generateMetadata and the page. likedByMe is always false
// here; StoryView loads the visitor's own like state after mount.
const getPost = cache(async (id: string): Promise<PostDetail | null> => {
  try {
    return await publicApi<PostDetail>(`/posts/${encodeURIComponent(id)}`);
  } catch (err) {
    if (err instanceof ApiError && err.code === "NOT_FOUND") return null;
    throw err;
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const post = await getPost((await params).id);
  if (!post) return { title: "Story not found | Doomigo" };
  return {
    title: `${post.title} | Doomigo`,
    description: post.body.replace(/\s+/g, " ").trim().slice(0, 160),
  };
}

// C-09 · BLG-05, BLG-06, BLG-07, GEN-09, GEN-10.
export default async function StoryPage({ params }: Props) {
  const post = await getPost((await params).id);
  if (!post) notFound();
  return <StoryView post={post} />;
}

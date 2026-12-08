import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { StoryView, type PostDetail } from "./StoryView";

type Props = { params: Promise<{ id: string }> };

// One backend call per request, shared by generateMetadata and the page. The visitor's cookies
// are forwarded, so likedByMe and the author's or an admin's view of a hidden post are right.
const getPost = cache(async (id: string): Promise<PostDetail | null> => {
  try {
    return await serverApi<PostDetail>(`/posts/${encodeURIComponent(id)}`);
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

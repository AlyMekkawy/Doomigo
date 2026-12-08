import type { Metadata } from "next";
import { MyStories } from "./MyStories";

export const metadata: Metadata = { title: "My stories | Doomigo" };

// C-14 · BLG-03. proxy.ts already sends guests to sign in. The page lives in the URL (?page=).
export default async function MyStoriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { page } = await searchParams;
  const number = typeof page === "string" && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1;
  return <MyStories page={number} />;
}

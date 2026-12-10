import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { MyStories, type MyStoriesResult } from "./MyStories";
import { PAGE_SIZE, pageHref } from "./my-stories-query";

export const metadata: Metadata = { title: "My stories | Doomigo" };

// C-14 · BLG-03. Dynamic SSR (docs/RENDERING.md): private to the signed-in author, so it renders on
// every request. proxy.ts already sends guests to sign in. The page lives in the URL (?page=).
export default async function MyStoriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { page } = await searchParams;
  const number = typeof page === "string" && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1;
  let result: MyStoriesResult;
  try {
    result = { data: await serverApi<Extract<MyStoriesResult, { data: unknown }>["data"]>("/posts/mine", { query: { page: number, limit: PAGE_SIZE } }) };
  } catch (err) {
    // An expired or unknown session: sign in again and come back here.
    if (err instanceof ApiError && err.status === 401) redirect(`/sign-in?next=${encodeURIComponent(pageHref(number))}`);
    const e = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
    result = { error: { status: e.status, code: e.code, message: e.message } };
  }
  // E.g. the only story on the last page was just deleted.
  if ("data" in result) {
    const last = Math.max(1, Math.ceil(result.data.total / result.data.limit));
    if (number > last) redirect(pageHref(last));
  }
  return <MyStories result={result} />;
}

import type { Metadata } from "next";
import { PageHeader } from "@/src/components/layouts";
import { ButtonLink } from "@/src/components/ui";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { StoriesSearch, type PostListItem, type StoriesResult } from "./StoriesSearch";
import { PAGE_SIZE, readFilters } from "./stories-query";
import styles from "./stories.module.css";

export const metadata: Metadata = {
  title: "Stories | Doomigo",
  description: "Read travel stories from other Doomigo travelers. Search by title, tag or author.",
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// C-08 · BLG-02, BLG-09. Dynamic SSR (docs/RENDERING.md): every search is its own URL, so the server
// runs it on each request and the client renders the result.
export default async function StoriesPage({ searchParams }: Props) {
  const filters = readFilters(await searchParams);
  let result: StoriesResult;
  try {
    const data = await serverApi<{ items: PostListItem[]; page: number; limit: number; total: number }>("/posts", {
      query: { q: filters.q, tag: filters.tag, page: filters.page, limit: PAGE_SIZE },
    });
    result = { data };
  } catch (err) {
    const e = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again.");
    result = { error: { status: e.status, code: e.code, message: e.message, details: e.details } };
  }
  return (
    <div className={styles.page}>
      <PageHeader
        title="Stories"
        meta="Trips other travelers wrote about. Search by title, tag or author."
        actions={<ButtonLink href="/stories/new" iconStart="pen">Write a story</ButtonLink>}
      />
      <StoriesSearch filters={filters} result={result} />
    </div>
  );
}

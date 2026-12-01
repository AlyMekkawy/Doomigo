import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/src/components/layouts";
import { ButtonLink } from "@/src/components/ui";
import { StoriesSearch, StoriesSkeleton } from "./StoriesSearch";
import styles from "./stories.module.css";

export const metadata: Metadata = {
  title: "Stories | Doomigo",
  description: "Read travel stories from other Doomigo travelers. Search by title, tag or author.",
};

// C-08 · BLG-02, BLG-09. The search reads the URL, so it renders inside Suspense (useSearchParams).
export default function StoriesPage() {
  return (
    <div className={styles.page}>
      <PageHeader
        title="Stories"
        meta="Trips other travelers wrote about. Search by title, tag or author."
        actions={<ButtonLink href="/stories/new" iconStart="pen">Write a story</ButtonLink>}
      />
      <Suspense fallback={<StoriesSkeleton />}>
        <StoriesSearch />
      </Suspense>
    </div>
  );
}

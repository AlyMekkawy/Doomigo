"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { EmptyState } from "@/src/components/brand";
import { CollectionGrid, CollectionLayout, ErrorState, LoadingState, PageHeader, Pagination } from "@/src/components/layouts";
import { Badge, Button, ButtonLink, Card, ConfirmDialog, Icon, StatusBadge, useToast } from "@/src/components/ui";
import { ApiError, api } from "@/src/lib/api";
import { formatDate } from "@/src/lib/format";
import { storyChanged } from "@/src/lib/revalidate";
import styles from "./mine.module.css";

// GET /api/posts/mine (blog.controller.ts): your own posts, drafts included, newest first.
type MyStory = {
  id: string;
  slug: string;
  title: string;
  status: "DRAFT" | "PUBLISHED";
  publishedAt: string | null;
  createdAt: string;
  likeCount: number;
  commentCount: number;
  isHidden: boolean;
};
type Page = { items: MyStory[]; page: number; limit: number; total: number };
/** What the server loaded for this page: the stories, or the error as plain data (it crosses to the client). */
export type MyStoriesResult = { data: Page } | { error: { status: number; code: string; message: string } };

export const PAGE_SIZE = 10;
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
export const pageHref = (page: number) => (page > 1 ? `/stories/mine?page=${page}` : "/stories/mine");
// Server-rendered, so dates print in one fixed zone (the platform's, Egypt) on the server and in the browser.
const TIME_ZONE = "Africa/Cairo";

/**
 * C-14 · My stories (BLG-03): drafts and published stories, each opening in the editor (W-02).
 * Dynamic SSR (docs/RENDERING.md): the server loads the page; paging, retry and delete re-render it.
 */
export function MyStories({ result }: { result: MyStoriesResult }) {
  const router = useRouter();
  const { toast } = useToast();
  const [deleting, setDeleting] = useState<MyStory | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Deleted cards disappear at once; the server's next render fills the gap.
  const [removed, setRemoved] = useState<string[]>([]);
  const [busy, startTransition] = useTransition();
  const contentRef = useRef<HTMLDivElement>(null);
  const focusAfterDelete = useRef(false);

  // The pressed Delete button goes away with its card, so focus returns to the list.
  useEffect(() => {
    if (!focusAfterDelete.current) return;
    focusAfterDelete.current = false;
    if (document.activeElement === document.body) contentRef.current?.focus();
  }, [removed]);

  const confirmDelete = async () => {
    if (!deleting) return;
    const story = deleting;
    try {
      await api(`/posts/${story.id}`, { method: "DELETE" });
    } catch (err) {
      // A 404 means it's already gone; anything else keeps the dialog open with the reason.
      if (!(err instanceof ApiError && err.status === 404)) {
        setDeleteError(err instanceof ApiError && err.code === "NETWORK_ERROR" ? err.message : "We couldn't delete this story. Please try again.");
        return;
      }
    }
    setDeleting(null);
    focusAfterDelete.current = true;
    setRemoved((ids) => [...ids, story.id]);
    // Its cached public page (C-09, ISR) goes too; if this fails, the page's timer removes it.
    await storyChanged(story.id).catch(() => {});
    startTransition(() => router.refresh());
    toast({ title: "Story deleted", description: `"${story.title}" is gone, with its comments and likes.`, tone: "success" });
  };

  const shown = "data" in result ? { ...result.data, items: result.data.items.filter((s) => !removed.includes(s.id)) } : null;

  function content() {
    if ("error" in result) {
      const offline = result.error.code === "NETWORK_ERROR";
      return (
        <ErrorState
          scene={offline ? "offline" : "serverError"}
          title="We couldn't load your stories"
          description={offline ? result.error.message : undefined}
          onRetry={() => startTransition(() => router.refresh())}
        />
      );
    }
    const { items, total } = shown!;
    // This page was just emptied but there are more: wait for the refetch.
    if (items.length === 0 && total > 0) return <LoadingState label="Loading your stories" />;
    if (items.length === 0) {
      return (
        <EmptyState
          scene="wishlist"
          title="No stories yet"
          description="Write about a trip you took: where you went, what you did, and what you'd tell a friend. Save it as a draft until it's ready."
          actions={<ButtonLink href="/stories/new" variant="primary" iconStart="pen">Write a story</ButtonLink>}
        />
      );
    }
    return (
      <CollectionGrid list>
        {items.map((story) => (
          <li key={story.id}>
            <StoryCard story={story} onDelete={() => { setDeleteError(null); setDeleting(story); }} />
          </li>
        ))}
      </CollectionGrid>
    );
  }

  return (
    <div className={styles.page}>
      <CollectionLayout
        header={
          <PageHeader
            title="My stories"
            meta="Drafts and published stories, newest first."
            actions={<ButtonLink href="/stories/new" variant="primary" iconStart="pen">Write a story</ButtonLink>}
          />
        }
        footer={
          shown && shown.total > shown.limit ? (
            <Pagination
              page={shown.page}
              pageSize={shown.limit}
              total={shown.total}
              onPageChange={(next) => startTransition(() => router.push(pageHref(next)))}
            />
          ) : undefined
        }
      >
        <div ref={contentRef} tabIndex={-1} className={styles.content} aria-busy={busy || undefined}>
          {content()}
        </div>
      </CollectionLayout>

      <ConfirmDialog
        open={Boolean(deleting)}
        onCancel={() => setDeleting(null)}
        onConfirm={confirmDelete}
        tone="destructive"
        title={`Delete "${deleting?.title ?? ""}"?`}
        body="It's removed for everyone, together with its comments, likes and images. You can't undo this."
        confirmLabel="Delete story"
        busyLabel="Deleting…"
        error={deleteError}
      />
    </div>
  );
}

function StoryCard({ story, onDelete }: { story: MyStory; onDelete: () => void }) {
  const published = story.status === "PUBLISHED";
  const date = published && story.publishedAt ? story.publishedAt : story.createdAt;
  return (
    <Card as="article" padding="standard" className={styles.card}>
      <div className={styles.head}>
        <h2 className={styles.title}>{story.title}</h2>
        <div className={styles.badges}>
          <StatusBadge kind="blogPost" status={story.status} />
          {story.isHidden ? <Badge tone="warning" icon="eye">Hidden by a moderator</Badge> : null}
        </div>
      </div>
      <p className={styles.meta}>
        {published ? "Published" : "Started"} <time dateTime={date}>{formatDate(date, TIME_ZONE)}</time>
        <span className={styles.stat}><Icon name="heart" size={16} />{plural(story.likeCount, "like", "likes")}</span>
        <span className={styles.stat}><Icon name="blog" size={16} />{plural(story.commentCount, "comment", "comments")}</span>
      </p>
      <div className={styles.actions}>
        <ButtonLink href={`/stories/${story.id}/edit`} iconStart="pen" aria-label={`Edit "${story.title}"`}>Edit</ButtonLink>
        {published && !story.isHidden ? (
          <ButtonLink href={`/stories/${story.id}`} variant="ghost" iconStart="eye" aria-label={`View "${story.title}"`}>View</ButtonLink>
        ) : null}
        <Button variant="ghost" iconStart="close" onClick={onDelete} aria-label={`Delete "${story.title}"`} className={styles.danger}>Delete</Button>
      </div>
    </Card>
  );
}

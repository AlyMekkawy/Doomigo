"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { EmptyState } from "@/src/components/brand";
import { CollectionGrid, CollectionLayout, ErrorState, LoadingState, PageHeader, Pagination } from "@/src/components/layouts";
import { Badge, Button, ButtonLink, Card, ConfirmDialog, Icon, StatusBadge, useToast } from "@/src/components/ui";
import { ApiError, api } from "@/src/lib/api";
import { formatDate } from "@/src/lib/format";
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
/** What one fetch returned; `page` says which page it answers. */
type Result = { page: number; data?: Page; error?: ApiError };

const PAGE_SIZE = 10;
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
const pageHref = (page: number) => (page > 1 ? `/stories/mine?page=${page}` : "/stories/mine");
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** C-14 · My stories (BLG-03): drafts and published stories, each opening in the editor (W-02). */
export function MyStories({ page }: { page: number }) {
  const router = useRouter();
  const { toast } = useToast();
  const [result, setResult] = useState<Result | null>(null);
  const [version, setVersion] = useState(0);
  const [deleting, setDeleting] = useState<MyStory | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const contentRef = useRef<HTMLDivElement>(null);
  const focusAfterDelete = useRef(false);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let live = true; // a newer page or reload makes this answer stale
    api<Page>("/posts/mine", { query: { page, limit: PAGE_SIZE } })
      .then((data) => {
        if (!live) return;
        const lastPage = Math.max(1, Math.ceil(data.total / data.limit));
        // E.g. the only story on the last page was just deleted.
        if (page > lastPage) return router.replace(pageHref(lastPage));
        setResult({ page, data });
      })
      .catch((err: unknown) => {
        if (!live) return;
        const error = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
        // api() already redirects an expired session; this is a cookie that no longer counts at all.
        if (error.code === "UNAUTHENTICATED") return router.replace(`/sign-in?next=${encodeURIComponent(pageHref(page))}`);
        if (error.code !== "SESSION_EXPIRED") setResult({ page, error });
      });
    return () => {
      live = false;
    };
  }, [page, version, router]);

  // The pressed Delete button goes away with its card, so focus returns to the list.
  useEffect(() => {
    if (!focusAfterDelete.current) return;
    focusAfterDelete.current = false;
    if (document.activeElement === document.body) contentRef.current?.focus();
  }, [result]);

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
    // Drop the card at once, then fetch the page again to fill the gap.
    setResult((r) => (r?.data ? { ...r, data: { ...r.data, items: r.data.items.filter((s) => s.id !== story.id), total: r.data.total - 1 } } : r));
    reload();
    toast({ title: "Story deleted", description: `"${story.title}" is gone, with its comments and likes.`, tone: "success" });
  };

  const current = result?.page === page ? result : null;
  // While the next page loads, keep the last list on screen, marked busy, so the pager stays put.
  const shown = current ?? (result?.data ? result : null);
  const busy = !current && !!shown;

  function content() {
    if (!shown) return <LoadingState label="Loading your stories" />;
    if (shown.error) {
      const offline = shown.error.code === "NETWORK_ERROR";
      return (
        <ErrorState
          scene={offline ? "offline" : "serverError"}
          title="We couldn't load your stories"
          description={offline ? shown.error.message : undefined}
          onRetry={() => {
            setResult(null);
            reload();
          }}
        />
      );
    }
    const { items, total } = shown.data!;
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
          shown?.data && shown.data.total > shown.data.limit ? (
            <Pagination
              page={shown.data.page}
              pageSize={shown.data.limit}
              total={shown.data.total}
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
        {published ? "Published" : "Started"} <time dateTime={date}>{formatDate(date, localZone())}</time>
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

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { DetailLayout, DetailSection, PageHeader } from "@/src/components/layouts";
import { Alert, Badge, Button, ButtonLink, Card, ConfirmDialog, Icon, TextArea, stretchedLink, useToast } from "@/src/components/ui";
import { ApiError, api, fieldErrors } from "@/src/lib/api";
import { ModerateContent } from "@/src/features/content-reports/ui/moderate-content";
import { cx } from "@/src/lib/cx";
import { formatDate } from "@/src/lib/format";
import { useSession } from "@/src/lib/session";
import { ReportDialog, type ReportTarget } from "./ReportDialog";
import styles from "./story.module.css";

// GET /api/posts/:id (blog.controller.ts). Comments come oldest first, a page at a time.
export type StoryComment = {
  id: string;
  author: { id: string | null; name: string };
  body: string;
  createdAt: string;
  editedAt: string | null;
  isHidden: boolean;
};
export type PostDetail = {
  id: string;
  slug: string;
  title: string;
  body: string;
  author: { id: string; name: string };
  publishedAt: string | null;
  tags: string[];
  images: { url: string }[];
  likeCount: number;
  commentCount: number;
  isHidden: boolean;
  itinerary: { id: string; title: string } | null;
  likedByMe: boolean;
  comments: { items: StoryComment[]; page: number; limit: number; total: number };
};

const MAX_COMMENT_LENGTH = 500;
// The page renders on the server and in the browser, so dates use one fixed zone (the platform's,
// Egypt) to print the same text in both.
const TIME_ZONE = "Africa/Cairo";

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

function problem(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.code === "NETWORK_ERROR") return err.message;
    if (err.status === 404) return "This story isn't available any more.";
  }
  return fallback;
}

export function StoryView({ post }: { post: PostDetail }) {
  const { user } = useSession();
  const { toast } = useToast();
  const router = useRouter();
  const signInHref = `/sign-in?next=${encodeURIComponent(`/stories/${post.id}`)}`;
  const isAuthor = Boolean(user && user.id === post.author.id);
  const open = !post.isHidden; // GEN-10: a hidden story can't be liked, commented on or reported.

  const [liked, setLiked] = useState(post.likedByMe);
  const [likeCount, setLikeCount] = useState(post.likeCount);
  const [liking, setLiking] = useState(false);

  const [comments, setComments] = useState(post.comments.items);
  const [total, setTotal] = useState(post.comments.total);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<StoryComment | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [report, setReport] = useState<ReportTarget | null>(null);

  const limit = post.comments.limit;

  // The page is cached for everyone (ISR), so likes and comments are reloaded here: the like state is
  // the visitor's own, and the counts move faster than the cache. A failure keeps the cached values.
  const [fresh, setFresh] = useState(false);
  const viewerId = user === undefined ? undefined : (user?.id ?? null);
  useEffect(() => {
    if (viewerId === undefined) return;
    let live = true;
    api<PostDetail>(`/posts/${post.id}`, { query: { limit }, noRedirect: true })
      .then((latest) => {
        if (!live) return;
        setLiked(latest.likedByMe);
        setLikeCount(latest.likeCount);
        setComments(latest.comments.items);
        setTotal(latest.comments.total);
      })
      .catch(() => {})
      .finally(() => {
        if (live) setFresh(true);
      });
    return () => {
      live = false;
    };
  }, [post.id, limit, viewerId]);
  // Paged by how many are loaded, not a page counter: deleting one shifts the rest back a place on the
  // server, so the next unseen comment is on page floor(loaded / limit) + 1 (overlap is dropped by id).
  const hasMore = comments.length < total;

  // BLG-06: shown at once, then corrected (or undone) by the server's answer.
  const toggleLike = async () => {
    if (liking) return;
    const next = !liked;
    setLiking(true);
    setLiked(next);
    setLikeCount((n) => n + (next ? 1 : -1));
    try {
      const state = await api<{ liked: boolean; likeCount: number }>(`/posts/${post.id}/like`, { method: next ? "POST" : "DELETE" });
      setLiked(state.liked);
      setLikeCount(state.likeCount);
    } catch (err) {
      setLiked(!next);
      setLikeCount((n) => n + (next ? -1 : 1));
      toast({ title: next ? "We couldn't like this story" : "We couldn't remove your like", description: problem(err, "Please try again."), tone: "danger" });
    } finally {
      setLiking(false);
    }
  };

  // After "Show more comments", focus the first new comment; the button may be gone by then.
  const focusComment = useRef<string | null>(null);
  useEffect(() => {
    if (!focusComment.current) return;
    document.getElementById(`comment-${focusComment.current}`)?.focus();
    focusComment.current = null;
  }, [comments]);

  const loadMore = async () => {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const next = await api<PostDetail>(`/posts/${post.id}`, { query: { page: Math.floor(comments.length / limit) + 1, limit } });
      focusComment.current = next.comments.items.find((c) => !comments.some((x) => x.id === c.id))?.id ?? null;
      setComments((list) => [...list, ...next.comments.items.filter((c) => !list.some((x) => x.id === c.id))]);
      setTotal(next.comments.total);
    } catch (err) {
      setMoreError(problem(err, "We couldn't load more comments. Please try again."));
    } finally {
      setLoadingMore(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const target = deleting;
    try {
      await api(`/comments/${target.id}`, { method: "DELETE" });
    } catch (err) {
      // A 404 means it's already gone; anything else keeps the dialog open with the reason.
      if (!(err instanceof ApiError && err.status === 404)) {
        setDeleteError(problem(err, "We couldn't delete your comment. Please try again."));
        return;
      }
    }
    setComments((list) => list.filter((c) => c.id !== target.id));
    setTotal((n) => Math.max(0, n - 1));
    setDeleting(null);
    toast({ title: "Comment deleted", tone: "success" });
  };

  const likeLabel = `${liked ? "Liked" : "Like"} · ${likeCount.toLocaleString("en")}`;
  // BLG-04: the author's way back into the editor (also on a hidden story, which they can still edit).
  const editLink = isAuthor ? <ButtonLink href={`/stories/${post.id}/edit`} iconStart="pen">Edit story</ButtonLink> : null;
  const actions = open ? (
    <>
      {editLink}
      {user === null ? (
        <ButtonLink href={signInHref} iconStart="heart">{likeLabel}</ButtonLink>
      ) : user && user.role !== "TRAVELER" ? (
        <span className={styles.likeCount}><Icon name="heart" size={20} />{plural(likeCount, "like", "likes")}</span>
      ) : (
        <Button iconStart="heart" aria-pressed={liked} onClick={toggleLike} disabled={user === undefined || !fresh} className={cx(liked && styles.liked)}>
          {likeLabel}
        </Button>
      )}
      {user?.role === "TRAVELER" && !isAuthor ? (
        <Button variant="ghost" iconStart="flag" onClick={() => setReport({ targetType: "BLOG_POST", targetId: post.id, label: "story" })}>Report</Button>
      ) : user === null ? (
        <ButtonLink href={signInHref} variant="ghost" iconStart="flag">Report</ButtonLink>
      ) : null}
      <ModerateContent type="BLOG_POST" id={post.id} onDone={() => router.push("/stories")} />
    </>
  ) : (
    <>
      {editLink}
      <span className={styles.likeCount}><Icon name="heart" size={20} />{plural(likeCount, "like", "likes")}</span>
    </>
  );

  const paragraphs = post.body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

  return (
    <div className={styles.page}>
      <DetailLayout
        header={
          <PageHeader
            breadcrumbs={[{ label: "Stories", href: "/stories" }, { label: post.title }]}
            title={post.title}
            meta={
              <>
                By <Link href={`/authors/${post.author.id}`}>{post.author.name}</Link>
                {post.publishedAt ? <> · <time dateTime={post.publishedAt}>{formatDate(post.publishedAt, TIME_ZONE)}</time></> : null}
              </>
            }
            actions={actions}
          />
        }
        media={post.images.length ? <Gallery images={post.images} title={post.title} /> : undefined}
      >
        {post.isHidden ? (
          <Alert tone="warning" title="A moderator hid this story">
            Only you and Doomigo staff can see it. Likes, comments and reports are closed while it&rsquo;s hidden.
          </Alert>
        ) : null}

        <div className={styles.body}>
          {paragraphs.map((p, i) => <p key={i}>{p}</p>)}
        </div>

        {post.tags.length ? (
          <ul className={styles.tags} aria-label="Tags">
            {post.tags.map((t) => (
              <li key={t}><Link href={`/stories?tag=${encodeURIComponent(t)}`}>{t}</Link></li>
            ))}
          </ul>
        ) : null}

        {post.itinerary ? (
          <Card interactive padding="compact" className={styles.itinerary}>
            <Icon name="itinerary" size={24} />
            <span className={styles.itineraryText}>
              <span className="dg-overline">Linked itinerary</span>
              <Link href={`/itineraries/${post.itinerary.id}`} className={stretchedLink}>{post.itinerary.title}</Link>
            </span>
            <Icon name="chevronRight" size={20} />
          </Card>
        ) : null}

        <DetailSection id="comments" title={`Comments (${total.toLocaleString("en")})`}>
          {comments.length ? (
            <ol className={styles.comments}>
              {comments.map((c) => (
                <CommentItem
                  key={c.id}
                  comment={c}
                  mine={Boolean(user && c.author.id === user.id)}
                  canReport={user?.role === "TRAVELER" && open && !c.isHidden}
                  reportSignInHref={user === null && open && !c.isHidden ? signInHref : undefined}
                  onModerated={(action) => {
                    if (action === "hide") return setComments((list) => list.map((x) => (x.id === c.id ? { ...x, isHidden: true } : x)));
                    setComments((list) => list.filter((x) => x.id !== c.id));
                    setTotal((n) => Math.max(0, n - 1));
                  }}
                  onUpdated={(updated) => setComments((list) => list.map((x) => (x.id === updated.id ? updated : x)))}
                  onDelete={() => { setDeleteError(null); setDeleting(c); }}
                  onReport={() => setReport({ targetType: "COMMENT", targetId: c.id, label: "comment" })}
                />
              ))}
            </ol>
          ) : (
            <p className={styles.muted}>No comments yet.{open && user !== undefined ? " Start the conversation." : ""}</p>
          )}

          {hasMore ? (
            <Button onClick={loadMore} loading={loadingMore} loadingLabel="Loading comments…" className={styles.more}>
              Show more comments
            </Button>
          ) : null}
          {moreError ? <Alert tone="danger" title={moreError} /> : null}

          {!open ? null : user === null ? (
            <div className={styles.signIn}>
              <p>Sign in to like this story and join the conversation.</p>
              <ButtonLink href={signInHref} variant="primary">Sign in</ButtonLink>
            </div>
          ) : user?.role === "TRAVELER" ? (
            <CommentForm
              postId={post.id}
              onAdded={(c) => {
                // Oldest first (BLG-05): with older comments still unloaded, it arrives with the last page instead.
                if (!hasMore) setComments((list) => [...list, c]);
                setTotal((n) => n + 1);
                toast({ title: "Comment posted", description: hasMore ? "It's at the end of the thread." : undefined, tone: "success" });
              }}
            />
          ) : null}
        </DetailSection>
      </DetailLayout>

      <ConfirmDialog
        open={Boolean(deleting)}
        onCancel={() => setDeleting(null)}
        onConfirm={confirmDelete}
        tone="destructive"
        title="Delete your comment?"
        body="It's removed from this story for everyone. You can't undo this."
        confirmLabel="Delete comment"
        busyLabel="Deleting…"
        error={deleteError}
      />
      <ReportDialog
        key={report?.targetId ?? "none"}
        target={report}
        onClose={() => setReport(null)}
        onReported={() => {
          setReport(null);
          toast({ title: "Thanks for telling us", description: "Our team will review your report.", tone: "success" });
        }}
      />
    </div>
  );
}

function Gallery({ images, title }: { images: { url: string }[]; title: string }) {
  return (
    <div className={cx(styles.gallery, images.length === 1 && styles.single)}>
      {images.map((img, i) => (
        // Backend uploads come through the /uploads rewrite; next/image is not set up for them.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={img.url}
          src={img.url}
          alt={`Photo ${i + 1} of ${images.length} from "${title}"`}
          loading={i === 0 ? "eager" : "lazy"}
          className={i === 0 ? styles.lead : styles.photo}
        />
      ))}
    </div>
  );
}

function CharacterCount({ length, max }: { length: number; max: number }) {
  const left = max - length;
  return (
    <>
      <span aria-hidden="true">{plural(left, "character", "characters")} left</span>
      {/* Announced only near the limit, so typing isn't read out on every key. */}
      <span className="dg-sr-only" aria-live="polite">{left <= 20 ? `${plural(left, "character", "characters")} left` : ""}</span>
    </>
  );
}

function CommentItem({
  comment, mine, canReport, reportSignInHref, onModerated, onUpdated, onDelete, onReport,
}: {
  comment: StoryComment;
  mine: boolean;
  canReport: boolean;
  reportSignInHref?: string;
  onModerated: (action: "hide" | "delete") => void;
  onUpdated: (c: StoryComment) => void;
  onDelete: () => void;
  onReport: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body) {
      setError("Write something, or delete the comment instead.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await api<Omit<StoryComment, "isHidden">>(`/comments/${comment.id}`, { method: "PATCH", body: { body } });
      onUpdated({ ...comment, ...updated });
      setEditing(false);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 403
          ? "A moderator hid this comment, so it can't be edited. You can still delete it."
          : fieldErrors(err).body
            ? `Keep it between 1 and ${MAX_COMMENT_LENGTH} characters.`
            : problem(err, "We couldn't save your changes. Please try again."),
      );
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    setDraft(comment.body);
    setError(null);
    setEditing(false);
  };

  return (
    <li id={`comment-${comment.id}`} tabIndex={-1} className={styles.comment}>
      <div className={styles.commentHead}>
        {comment.author.id ? (
          <Link href={`/authors/${comment.author.id}`} className={styles.commentAuthor}>{comment.author.name}</Link>
        ) : (
          <span className={styles.commentAuthor}>{comment.author.name}</span>
        )}
        <span className={styles.muted}>
          <time dateTime={comment.createdAt}>{formatDate(comment.createdAt, TIME_ZONE)}</time>
          {comment.editedAt ? " · edited" : ""}
        </span>
        {comment.isHidden ? <Badge tone="warning" icon="eye">Hidden by a moderator</Badge> : null}
      </div>

      {editing ? (
        <form className={styles.editForm} onSubmit={save} noValidate>
          <TextArea
            label="Edit your comment"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={MAX_COMMENT_LENGTH}
            rows={3}
            autoFocus
            error={error ?? undefined}
            help={<CharacterCount length={draft.length} max={MAX_COMMENT_LENGTH} />}
          />
          <div className={styles.row}>
            <Button variant="ghost" onClick={cancel} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="secondary" loading={saving} loadingLabel="Saving…">Save changes</Button>
          </div>
        </form>
      ) : (
        <>
          <p className={styles.commentBody}>{comment.body}</p>
          <div className={styles.row}>
              {mine && !comment.isHidden ? <Button variant="ghost" iconStart="pen" onClick={() => setEditing(true)}>Edit</Button> : null}
              {mine ? <Button variant="ghost" iconStart="close" onClick={onDelete}>Delete</Button> : null}
              {!mine && canReport ? <Button variant="ghost" iconStart="flag" onClick={onReport}>Report</Button> : null}
              {reportSignInHref ? <ButtonLink href={reportSignInHref} variant="ghost" iconStart="flag">Report</ButtonLink> : null}
              <ModerateContent type="COMMENT" id={comment.id} hidden={comment.isHidden} onDone={onModerated} />
          </div>
        </>
      )}
    </li>
  );
}

function CommentForm({ postId, onAdded }: { postId: string; onAdded: (c: StoryComment) => void }) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body) {
      setError("Write a comment before posting.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api<Omit<StoryComment, "isHidden">>(`/posts/${postId}/comments`, { body: { body } });
      onAdded({ ...created, isHidden: false });
      setDraft("");
    } catch (err) {
      setError(fieldErrors(err).body ? `Keep it between 1 and ${MAX_COMMENT_LENGTH} characters.` : problem(err, "We couldn't post your comment. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={styles.commentForm} onSubmit={submit} noValidate>
      <TextArea
        label="Add a comment"
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          if (error) setError(null);
        }}
        maxLength={MAX_COMMENT_LENGTH}
        rows={3}
        error={error ?? undefined}
        help={<CharacterCount length={draft.length} max={MAX_COMMENT_LENGTH} />}
      />
      <Button type="submit" variant="primary" loading={busy} loadingLabel="Posting…" className={styles.post}>Post comment</Button>
    </form>
  );
}

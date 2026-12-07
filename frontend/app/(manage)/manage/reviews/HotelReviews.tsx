"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/src/components/brand";
import { ErrorState, InboxItem, InboxLayout, LoadingState, NoAccess, PageHeader, Pagination } from "@/src/components/layouts";
import { Badge, Button, SegmentedControl, useToast } from "@/src/components/ui";
import { ApiError, api, fieldErrors } from "@/src/lib/api";
import { formatDate } from "@/src/lib/format";
import { useSetSidebarCount } from "../ManageFrame";
import { REPLY_FIELD_ID, ReplyComposer, ReviewDetail, notifiedLine } from "./ReviewDetail";
import {
  PAGE_SIZE,
  plural,
  reviewsHref,
  type CreatedReply,
  type HotelReview,
  type ReviewsPage,
  type ReviewsQuery,
  type ReviewsView,
} from "./reviews-query";
import styles from "./HotelReviews.module.css";

/** What one fetch returned; `view` is the URL it answers. */
type Result = { view: string } & ({ data: ReviewsPage; needsCount: number; error?: never } | { error: ApiError; data?: never });
/** Where focus goes after the next render (A9 keeps the keyboard in the queue). */
type FocusTarget = { kind: "item"; id: string } | { kind: "composer" } | { kind: "list" } | null;

const asApiError = (err: unknown) => (err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again."));
const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const shortDate = (instant: string) => formatDate(instant, viewerZone()).replace(/^\w+ /, ""); // "12 Mar 2026"
const excerpt = (text: string | null) => (text ? (text.length > 90 ? `${text.slice(0, 90).trimEnd()}…` : text) : "Rating only");
const isTyping = (el: EventTarget | null) => el instanceof HTMLElement && Boolean(el.closest("input, textarea, select, [contenteditable='true']"));

/**
 * M-18 · The hotel's reviews and the moderator's replies (HTL-24, HTL-26), as an A9 inbox. The view
 * and page live in the URL; "Needs a reply" (unanswered=true) is the default.
 */
export function HotelReviews({ hotelId, query }: { hotelId: string; query: ReviewsQuery }) {
  const router = useRouter();
  const { toast } = useToast();
  const view = reviewsHref(query);
  const [result, setResult] = useState<Result | null>(null);
  const [version, setVersion] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [full, setFull] = useState<ReadonlySet<string>>(new Set());
  // Replies can't be deleted and each one notifies the guest, so a review never has two sends in flight.
  const inFlight = useRef(new Set<string>());
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set());
  const [forbidden, setForbidden] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef<FocusTarget>(null);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const setSidebarCount = useSetSidebarCount();
  const resultRef = useRef(result);

  useEffect(() => {
    let live = true; // a newer view, page or reload makes this answer stale
    // A reload behind a list already on screen (after a reply) keeps that list if it fails.
    const background = version > 0 && resultRef.current?.view === view && Boolean(resultRef.current.data);
    const path = `/hotels/${hotelId}/reviews`;
    const needsOnly = query.view === "needs";
    const list = api<ReviewsPage>(path, { query: { page: query.page, limit: PAGE_SIZE, unanswered: needsOnly ? true : undefined } });
    // The "Needs a reply" count for its label; on that view the list's total is the count.
    const needs = needsOnly ? list.then((data) => data.total) : api<ReviewsPage>(path, { query: { limit: 1, unanswered: true } }).then((data) => data.total);
    Promise.all([list, needs])
      .then(([data, needsCount]) => {
        if (!live) return;
        const last = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
        // E.g. the last review on the last page of "Needs a reply" was just answered.
        if (query.page > last) return router.replace(reviewsHref({ ...query, page: last }), { scroll: false });
        setResult({ view, data, needsCount });
      })
      .catch((err: unknown) => {
        if (!live) return;
        const error = asApiError(err);
        // api() already sends an expired session to sign in.
        if (error.code === "SESSION_EXPIRED") return;
        if (!background) return setResult({ view, error });
        toast({ tone: "warning", title: "We couldn't refresh your reviews", description: "What's shown may be out of date.", action: { label: "Retry", onAction: reload } });
      });
    return () => {
      live = false;
    };
  }, [hotelId, query, view, version, router, toast, reload]);

  const current = result?.view === view ? result : null;
  // While the next view or page loads, the last list stays on screen (07-motion), marked busy.
  const shown = current ?? (result?.data ? result : null);
  const busy = !current && Boolean(shown);
  const items = shown?.data?.items ?? [];
  const selected = items.find((r) => r.id === selectedId) ?? null;

  // The keyboard handler reads the latest list and selection without re-subscribing.
  const itemsRef = useRef(items);
  const selectedRef = useRef(selected);
  useEffect(() => {
    itemsRef.current = items;
    selectedRef.current = selected;
    resultRef.current = result;
  });

  const needsShown = shown?.data ? shown.needsCount : undefined;
  useEffect(() => {
    if (needsShown !== undefined) setSidebarCount("unansweredReviews", needsShown);
  }, [needsShown, setSidebarCount]);

  const focusItem = useCallback((id: string) => {
    const index = itemsRef.current.findIndex((r) => r.id === id);
    const rows = listRef.current?.querySelectorAll<HTMLElement>(":scope ul > li");
    const button = index < 0 ? undefined : rows?.[index]?.querySelector<HTMLElement>("button");
    // On phones the list is hidden while a review is open: move to the review instead.
    if (button && button.offsetParent !== null) button.focus();
    else document.getElementById("review-heading")?.focus();
  }, []);

  useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    if (target.kind === "composer") document.getElementById(REPLY_FIELD_ID)?.focus();
    else if (target.kind === "item") focusItem(target.id);
    else listRef.current?.querySelector<HTMLElement>("button, a")?.focus();
  });

  const open = useCallback((id: string, focus = false) => {
    setSelectedId(id);
    if (focus) focusNext.current = { kind: "item", id };
  }, []);

  // A9: J and K move through the queue, unless the moderator is typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.key !== "j" && e.key !== "k")) return;
      if (isTyping(e.target) || document.querySelector("dialog[open]")) return;
      const list = itemsRef.current;
      if (list.length === 0) return;
      const index = list.findIndex((r) => r.id === selectedRef.current?.id);
      const next = e.key === "j" ? Math.min(list.length - 1, index + 1) : Math.max(0, index < 0 ? 0 : index - 1);
      e.preventDefault();
      open(list[next].id, true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const goTo = (next: ReviewsQuery) => router.push(reviewsHref(next), { scroll: false });

  const setFieldError = (id: string, message?: string) =>
    setErrors((prev) => {
      const next = { ...prev };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });

  async function sendReply(review: HotelReview) {
    const text = (drafts[review.id] ?? "").trim();
    if (!text) {
      setFieldError(review.id, "Write a reply before sending.");
      focusNext.current = { kind: "composer" };
      return;
    }
    if (inFlight.current.has(review.id)) return;
    inFlight.current.add(review.id);
    setSending(new Set(inFlight.current));
    // This call may finish after the moderator moved on: it only changes the list it was sent from,
    // and only moves the selection if this review is still the open one.
    const sentFrom = view;
    try {
      const reply = await api<CreatedReply>(`/reviews/${review.id}/reply`, { method: "POST", body: { text } });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[review.id];
        return next;
      });
      setFieldError(review.id);
      toast({ tone: "success", title: "Reply sent", description: notifiedLine(review) });

      // Show the change at once; the reload below brings the server's list and counts.
      const answered = review.replies.length === 0;
      const stillOpen = selectedRef.current?.id === review.id;
      if (query.view === "needs") {
        // The review leaves "Needs a reply": open the next one (A9), or go back to the list.
        if (stillOpen && resultRef.current?.view === sentFrom) {
          const latest = itemsRef.current;
          const index = latest.findIndex((r) => r.id === review.id);
          const rest = latest.filter((r) => r.id !== review.id);
          const next = rest[index] ?? rest[index - 1] ?? null;
          setSelectedId(next?.id ?? null);
          focusNext.current = next ? { kind: "composer" } : { kind: "list" };
        }
        setResult((r) =>
          r?.data && r.view === sentFrom
            ? { ...r, needsCount: Math.max(0, r.needsCount - 1), data: { ...r.data, items: r.data.items.filter((it) => it.id !== review.id), total: Math.max(0, r.data.total - 1) } }
            : r,
        );
      } else {
        if (stillOpen) focusNext.current = { kind: "composer" };
        setResult((r) =>
          r?.data && r.view === sentFrom
            ? {
                ...r,
                needsCount: answered ? Math.max(0, r.needsCount - 1) : r.needsCount,
                data: { ...r.data, items: r.data.items.map((it) => (it.id === review.id ? { ...it, replies: [...it.replies, reply] } : it)) },
              }
            : r,
        );
      }
      reload();
    } catch (err) {
      const error = asApiError(err);
      if (error.code === "SESSION_EXPIRED") return;
      if (error.status === 403) return setForbidden(true);
      if (error.code === "REPLY_LIMIT_REACHED") return setFull((prev) => new Set(prev).add(review.id));
      if (error.status === 404) {
        toast({ tone: "danger", title: "This review isn't available anymore", description: "An admin may have hidden it, or your hotel was deactivated." });
        if (selectedRef.current?.id === review.id) {
          setSelectedId(null);
          focusNext.current = { kind: "list" };
        }
        reload();
        return;
      }
      if (error.code === "VALIDATION_FAILED") {
        setFieldError(review.id, fieldErrors(error).text ?? "Check your reply and try again.");
        if (selectedRef.current?.id === review.id) focusNext.current = { kind: "composer" };
        return;
      }
      // The draft is kept, so Retry sends the same text.
      toast({ tone: "danger", title: "We couldn't send your reply", description: error.message, action: { label: "Retry", onAction: () => void sendReply(review) } });
    } finally {
      inFlight.current.delete(review.id);
      setSending(new Set(inFlight.current));
    }
  }

  if (forbidden) return <NoAccess description="Only the moderator of this hotel can reply to its reviews." homeHref="/manage" />;

  const data = shown?.data;
  const rating = data
    ? data.reviewCount > 0
      ? `${data.avgRating.toFixed(1)} out of 5 from ${plural(data.reviewCount, "rating", "ratings")}`
      : "No ratings yet"
    : "";

  let body;
  if (!shown) {
    body = <LoadingState label="Loading reviews" />;
  } else if (shown.error?.status === 404) {
    body = (
      <EmptyState
        compact
        icon="hotel"
        title="Your hotel isn't active"
        description="An admin has deactivated your hotel, so its reviews can't be shown or answered. Contact an admin if you think this is a mistake."
      />
    );
  } else if (shown.error) {
    body = (
      <ErrorState
        scene={shown.error.code === "NETWORK_ERROR" ? "offline" : "serverError"}
        title="We couldn't load your reviews"
        description={shown.error.code === "NETWORK_ERROR" ? shown.error.message : undefined}
        onRetry={() => {
          setResult(null);
          reload();
        }}
      />
    );
  } else if (data && items.length === 0) {
    body =
      query.view === "needs" && data.reviewCount > 0 ? (
        <EmptyState
          compact
          icon="check"
          title="You're all caught up"
          description="Every review of your hotel has a reply."
          actions={<Button onClick={() => goTo({ view: "all", page: 1 })}>Show all reviews</Button>}
        />
      ) : (
        <EmptyState compact icon="star" title="No reviews yet" description="When guests review a completed stay, their reviews appear here for you to answer." />
      );
  } else if (data) {
    const list = [
      ...items.map((review) => (
        <InboxItem
          key={review.id}
          // The icon says answered or not; the badge flags the work in "All reviews" (on "Needs a reply" every row needs one).
          icon={review.replies.length ? "check" : "star"}
          title={review.authorName}
          meta={`${review.rating} out of 5 · ${excerpt(review.text)}`}
          badge={query.view === "all" && review.replies.length === 0 ? <Badge tone="warning">Needs a reply</Badge> : undefined}
          time={shortDate(review.createdAt)}
          selected={review.id === selected?.id}
          onSelect={() => open(review.id, true)}
        />
      )),
      ...(data.total > PAGE_SIZE
        ? [
            <li key="pages" className={styles.pager}>
              <Pagination page={data.page} pageSize={PAGE_SIZE} total={data.total} onPageChange={(page) => goTo({ ...query, page })} />
            </li>,
          ]
        : []),
    ];
    body = (
      <InboxLayout
        listLabel={query.view === "needs" ? "Reviews that need a reply" : "All reviews"}
        list={list}
        hasSelection={Boolean(selected)}
        detail={
          selected ? (
            <ReviewDetail
              review={selected}
              onBack={() => {
                setSelectedId(null);
                focusNext.current = { kind: "item", id: selected.id };
              }}
            />
          ) : (
            <EmptyState compact icon="star" title="Choose a review" description="Pick a review from the list to read it in full and reply. J and K move through the list." />
          )
        }
        decision={
          selected ? (
            <ReplyComposer
              key={selected.id}
              review={selected}
              draft={drafts[selected.id] ?? ""}
              onDraftChange={(text) => {
                setDrafts((prev) => ({ ...prev, [selected.id]: text }));
                if (errors[selected.id] && text.trim()) setFieldError(selected.id);
              }}
              error={errors[selected.id]}
              sending={sending.has(selected.id)}
              limitReached={full.has(selected.id)}
              onSubmit={() => void sendReply(selected)}
            />
          ) : undefined
        }
      />
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        density="compact"
        title="Reviews"
        meta={<span role="status">{rating}</span>}
        views={
          <SegmentedControl<ReviewsView>
            legend="Show"
            options={[
              { value: "needs", label: needsShown === undefined ? "Needs a reply" : `Needs a reply (${needsShown.toLocaleString("en")})` },
              { value: "all", label: data ? `All reviews (${data.reviewCount.toLocaleString("en")})` : "All reviews" },
            ]}
            value={query.view}
            onChange={(next) => goTo({ view: next, page: 1 })}
          />
        }
      />
      <div ref={listRef} className={styles.inbox} aria-busy={busy || undefined}>
        {body}
      </div>
    </div>
  );
}

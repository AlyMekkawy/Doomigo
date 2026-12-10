"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { EmptyState } from "@/src/components/brand";
import { ErrorState, InboxItem, InboxLayout, LoadingState, PageHeader, Pagination } from "@/src/components/layouts";
import { Button, ButtonLink, SegmentedControl, useToast } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { refreshUnreadCount } from "@/src/lib/session";
import { useViewerZone } from "@/src/lib/useViewerZone";
import { bookingHref, notificationIcon, notificationTime, type Notification } from "./notification-display";
import styles from "./NotificationsInbox.module.css";

type Filter = "all" | "unread";
type Page = { items: Notification[]; page: number; limit: number; total: number };
/** What one fetch returned; `view` says which filter and page it answers. */
type Result = { view: string } & ({ data: Page; unreadCount: number; error?: never } | { error: ApiError; data?: never });
/** What the server page loaded (page.tsx): the page and the unread count, or the error as plain data. */
export type InboxInitial = { data: Page; unreadCount: number } | { error: { status: number; code: string; message: string } };

const toResult = (initial: InboxInitial, view: string): Result =>
  "data" in initial ? { view, ...initial } : { view, error: new ApiError(initial.error.status, initial.error.code, initial.error.message) };

function pageHref(page: number, filter: Filter): string {
  const query = new URLSearchParams();
  if (filter === "unread") query.set("unread", "true");
  if (page > 1) query.set("page", String(page));
  const qs = query.toString();
  return qs ? `/notifications?${qs}` : "/notifications";
}

/**
 * C-16 · Notifications (GEN-01). The filter and page live in the URL.
 * Dynamic SSR + Client Components (docs/RENDERING.md), not ISR: the URL is the same for everyone but each
 * inbox is its own, and the system adds to it at any time. The server loads each view; marking as read
 * refetches here.
 */
export function NotificationsInbox({ page, filter, initial }: { page: number; filter: Filter; initial: InboxInitial }) {
  const router = useRouter();
  const { toast } = useToast();
  const zone = useViewerZone();
  const view = pageHref(page, filter);
  const [result, setResult] = useState<Result | null>(() => toResult(initial, view));
  // A filter or page change re-renders the server page: take its answer.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setResult(toResult(initial, view));
  }
  const [navigating, startTransition] = useTransition();
  const go = (href: string, options?: { scroll: boolean }) => startTransition(() => router.push(href, options));
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [markingAll, setMarkingAll] = useState(false);
  const inFlight = useRef(new Set<string>());
  const listRef = useRef<HTMLDivElement>(null);
  /** Row index whose "Mark as read" just succeeded (-1 for Mark all); focus moves to the next row (A9). */
  const focusAfter = useRef<number | null>(null);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  // The server loaded this view; this runs after marking as read or "Try again".
  useEffect(() => {
    if (version === 0) return;
    let live = true; // a newer filter, page or reload makes this answer stale
    Promise.all([
      api<Page>("/notifications", { query: { page, unread: filter === "unread" ? true : undefined } }),
      api<{ count: number }>("/notifications/unread-count"),
    ])
      .then(([data, { count }]) => {
        if (!live) return;
        const lastPage = Math.max(1, Math.ceil(data.total / data.limit));
        // E.g. the last unread item on the last page was just read.
        if (page > lastPage) return router.replace(pageHref(lastPage, filter));
        setResult({ view, data, unreadCount: count });
      })
      .catch((err: unknown) => {
        if (!live) return;
        const error = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
        // api() already redirects an expired session; this is a cookie that no longer counts at all.
        if (error.code === "UNAUTHENTICATED") return router.replace(`/sign-in?next=${encodeURIComponent(view)}`);
        if (error.code !== "SESSION_EXPIRED") setResult({ view, error });
      });
    return () => {
      live = false;
    };
  }, [page, filter, view, version, router]);

  // The pressed button disappears once the server confirms; move focus to the next item (A9),
  // else the previous one, else the first control left in the list (e.g. the empty state's action).
  useEffect(() => {
    const index = focusAfter.current;
    if (index === null) return;
    focusAfter.current = null;
    const list = listRef.current;
    if (!list || document.activeElement !== document.body) return;
    const rows = list.querySelectorAll<HTMLElement>(":scope ul > li");
    const row = index < 0 ? undefined : (rows[index + 1] ?? rows[index - 1]);
    (row?.querySelector<HTMLElement>("a, button") ?? list.querySelector<HTMLElement>("a, button") ?? list).focus();
  }, [result]);

  /** Applies a change the server has confirmed, then fetches the list again. */
  function confirmed(isRead: (n: Notification) => Notification | null, unreadCount: (count: number) => number) {
    setResult((r) =>
      r?.data
        ? {
            view: r.view,
            data: { ...r.data, items: r.data.items.map((n) => isRead(n) ?? n) },
            unreadCount: unreadCount(r.unreadCount),
          }
        : r,
    );
    reload();
    refreshUnreadCount();
  }

  /** `index` is the row's position when the user pressed its "Mark as read" (not when opening a link). */
  async function markOne(id: string, index?: number) {
    if (inFlight.current.has(id)) return;
    inFlight.current.add(id);
    setPending(new Set(inFlight.current));
    try {
      const saved = await api<Notification>(`/notifications/${id}/read`, { method: "PATCH" });
      if (index !== undefined) focusAfter.current = index;
      confirmed((n) => (n.id === id ? saved : null), (count) => Math.max(0, count - 1));
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.code === "NOT_FOUND") reload();
      toast({
        tone: "danger",
        title: "We couldn't mark that notification as read",
        description: err.message,
        action: err.code === "NOT_FOUND" ? undefined : { label: "Retry", onAction: () => void markOne(id, index) },
      });
    } finally {
      inFlight.current.delete(id);
      setPending(new Set(inFlight.current));
    }
  }

  async function markAll() {
    setMarkingAll(true);
    try {
      await api("/notifications/read-all", { method: "PATCH" });
      focusAfter.current = -1;
      const readAt = new Date().toISOString();
      confirmed((n) => (n.readAt ? null : { ...n, readAt }), () => 0);
      toast({ tone: "success", title: "All notifications marked as read" });
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      toast({
        tone: "danger",
        title: "We couldn't mark your notifications as read",
        description: err.message,
        action: { label: "Retry", onAction: () => void markAll() },
      });
    } finally {
      setMarkingAll(false);
    }
  }

  const current = result?.view === view ? result : null;
  // While the next filter or page loads, keep the last list on screen (07-motion) so the pager and
  // the focused control stay put; the list is marked busy until the new answer arrives.
  const shown = current ?? (result?.data ? result : null);
  const busy = navigating || (!current && !!shown);
  const unreadCount = shown?.data ? shown.unreadCount : undefined;

  function list(data: Page) {
    if (data.items.length === 0) {
      return (
        <li>
          {filter === "unread" ? (
            <EmptyState
              compact
              icon="bell"
              title="You're all caught up"
              description="You have no unread notifications."
              actions={<Button onClick={() => go(pageHref(1, "all"))}>Show all notifications</Button>}
            />
          ) : (
            <EmptyState
              compact
              icon="bell"
              title="No notifications yet"
              description="Updates about your bookings and account will show up here."
              actions={<ButtonLink href="/">Go to the home page</ButtonLink>}
            />
          )}
        </li>
      );
    }
    return data.items.map((n, index) => {
      const unread = !n.readAt;
      return (
        <InboxItem
          key={n.id}
          icon={notificationIcon(n.type)}
          title={n.title}
          meta={n.message}
          time={notificationTime(n.createdAt, zone)}
          unread={unread}
          href={bookingHref(n)}
          // Opening an unread notification's booking also marks it as read.
          onSelect={unread && bookingHref(n) ? () => void markOne(n.id) : undefined}
          action={
            unread ? (
              <Button
                variant="ghost"
                loading={pending.has(n.id)}
                loadingLabel="Marking…"
                aria-label={`Mark as read: ${n.title}`}
                onClick={() => void markOne(n.id, index)}
              >
                Mark as read
              </Button>
            ) : undefined
          }
        />
      );
    });
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title="Notifications"
        meta={
          <span role="status">
            {unreadCount === undefined ? "" : unreadCount === 0 ? "No unread notifications" : `${unreadCount} unread`}
          </span>
        }
        actions={
          unreadCount ? (
            <Button loading={markingAll} loadingLabel="Marking all…" onClick={() => void markAll()}>
              Mark all as read
            </Button>
          ) : undefined
        }
      />
      <SegmentedControl<Filter>
        legend="Show"
        options={[
          { value: "all", label: "All" },
          { value: "unread", label: "Unread" },
        ]}
        value={filter}
        onChange={(next) => go(pageHref(1, next), { scroll: false })}
        className={styles.filter}
      />
      <div ref={listRef} tabIndex={-1} className={styles.list} aria-busy={busy || undefined}>
        {!shown ? (
          <LoadingState label="Loading notifications" />
        ) : shown.error ? (
          <ErrorState
            scene={shown.error.code === "NETWORK_ERROR" ? "offline" : "serverError"}
            title="We couldn't load your notifications"
            description={shown.error.code === "NETWORK_ERROR" ? shown.error.message : undefined}
            onRetry={() => {
              setResult(null);
              reload();
            }}
          />
        ) : (
          <InboxLayout listLabel="Notifications" list={list(shown.data)} />
        )}
      </div>
      {shown?.data && shown.data.total > shown.data.limit ? (
        <Pagination
          page={shown.data.page}
          pageSize={shown.data.limit}
          total={shown.data.total}
          onPageChange={(next) => go(pageHref(next, filter))}
        />
      ) : null}
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/src/components/brand";
import { ErrorState, InboxItem, InboxLayout, LoadingState, PageHeader, Pagination } from "@/src/components/layouts";
import { Button, ButtonLink, SegmentedControl, useToast } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { refreshUnreadCount } from "@/src/lib/session";
import { bookingHref, notificationIcon, notificationTime, type Notification } from "./notification-display";
import styles from "./NotificationsInbox.module.css";

type Filter = "all" | "unread";
type Page = { items: Notification[]; page: number; limit: number; total: number };
/** What one fetch returned; `view` says which filter and page it answers. */
type Result = { view: string } & ({ data: Page; unreadCount: number; error?: never } | { error: ApiError; data?: never });

function pageHref(page: number, filter: Filter): string {
  const query = new URLSearchParams();
  if (filter === "unread") query.set("unread", "true");
  if (page > 1) query.set("page", String(page));
  const qs = query.toString();
  return qs ? `/notifications?${qs}` : "/notifications";
}

/** C-16 · Notifications (GEN-01). The filter and page live in the URL. */
export function NotificationsInbox({ page, filter }: { page: number; filter: Filter }) {
  const router = useRouter();
  const { toast } = useToast();
  const view = pageHref(page, filter);
  const [result, setResult] = useState<Result | null>(null);
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [markingAll, setMarkingAll] = useState(false);
  const inFlight = useRef(new Set<string>());
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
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

  // The button that was pressed disappears once its work is done; keep keyboard focus in the list.
  useEffect(() => {
    if (!restoreFocus.current) return;
    if (document.activeElement === document.body) {
      restoreFocus.current = false;
      listRef.current?.focus({ preventScroll: true });
    }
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

  async function markOne(id: string) {
    if (inFlight.current.has(id)) return;
    inFlight.current.add(id);
    setPending(new Set(inFlight.current));
    try {
      const saved = await api<Notification>(`/notifications/${id}/read`, { method: "PATCH" });
      confirmed((n) => (n.id === id ? saved : null), (count) => Math.max(0, count - 1));
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.code === "NOT_FOUND") reload();
      toast({
        tone: "danger",
        title: "We couldn't mark that notification as read",
        description: err.message,
        action: err.code === "NOT_FOUND" ? undefined : { label: "Retry", onAction: () => void markOne(id) },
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
      restoreFocus.current = true;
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
  const unreadCount = current?.data ? current.unreadCount : undefined;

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
              actions={<Button onClick={() => router.push(pageHref(1, "all"))}>Show all notifications</Button>}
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
    return data.items.map((n) => {
      const unread = !n.readAt;
      return (
        <InboxItem
          key={n.id}
          icon={notificationIcon(n.type)}
          title={n.title}
          meta={n.message}
          time={notificationTime(n.createdAt)}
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
                onClick={() => {
                  restoreFocus.current = true;
                  void markOne(n.id);
                }}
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
        onChange={(next) => router.push(pageHref(1, next), { scroll: false })}
        className={styles.filter}
      />
      <div ref={listRef} tabIndex={-1} className={styles.list}>
        {!current ? (
          <LoadingState label="Loading notifications" />
        ) : current.error ? (
          <ErrorState
            scene={current.error.code === "NETWORK_ERROR" ? "offline" : "serverError"}
            title="We couldn't load your notifications"
            description={current.error.code === "NETWORK_ERROR" ? current.error.message : undefined}
            onRetry={() => {
              setResult(null);
              reload();
            }}
          />
        ) : (
          <InboxLayout listLabel="Notifications" list={list(current.data)} />
        )}
      </div>
      {current?.data && current.data.total > current.data.limit ? (
        <Pagination
          page={current.data.page}
          pageSize={current.data.limit}
          total={current.data.total}
          onPageChange={(next) => router.push(pageHref(next, filter))}
        />
      ) : null}
    </div>
  );
}

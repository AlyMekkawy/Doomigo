"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useOptimistic, useRef, useState, useTransition, type ReactNode } from "react";
// The sidebar badge lives in the /manage frame, as on develop (M-18 uses the same hook).
import { useSetSidebarCount } from "@/app/(manage)/manage/ManageFrame";
import { EmptyState } from "@/src/components/brand";
import { ErrorState, InboxItem, InboxLayout, LoadingState, NoAccess, PageHeader, Pagination } from "@/src/components/layouts";
import {
  Button,
  ConfirmDialog,
  SegmentedControl,
  Select,
  Spinner,
  useToast,
  type IconName,
} from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { formatDate } from "@/src/lib/format";
import { allStoriesChanged, storyChanged } from "@/src/lib/revalidate";
import { createListContentReportsUseCase } from "../application/list-content-reports.use-case";
import { createResolveContentReportUseCase, NoteTooLongError } from "../application/resolve-content-report.use-case";
import {
  buildContentReportsHref,
  excerptPreview,
  lastReportsPage,
  nextSelectionAfter,
  REASON_LABELS,
  RESOLUTION_DONE,
  TARGET_TYPE_LABELS,
  TARGET_TYPE_PLURALS,
  TARGET_TYPES,
} from "../domain/content-report.rules";
import type {
  ContentReport,
  ContentReportsPage,
  ContentReportStatus,
  ListContentReportsQuery,
  ReportTargetType,
  ResolutionAction,
} from "../domain/content-report.types";
import { createContentReportsHttpGateway } from "../infrastructure/content-report.http-gateway";
import { ReportDecisionBar } from "./report-decision-bar";
import { ReportDetail } from "./report-detail";
import styles from "./content-reports-view.module.css";

const gateway = createContentReportsHttpGateway(api);
const listReports = createListContentReportsUseCase(gateway);
const resolveReport = createResolveContentReportUseCase(gateway);

const LIST_LABEL = "Content reports";
// "6 Dec 2026": the M-18 list date, kept in UTC like the rest of the admin console.
const shortDate = (instant: string) => formatDate(instant, "UTC").replace(/^\w+ /, "");

const TYPE_ICON: Record<ReportTargetType, IconName> = {
  BLOG_POST: "blog",
  COMMENT: "file",
  REVIEW: "star",
  ITINERARY: "itinerary",
};

const TYPE_OPTIONS = [
  { value: "", label: "All content" },
  ...TARGET_TYPES.map((t) => ({ value: t, label: TARGET_TYPE_LABELS[t] })),
];

/** One fetch's answer. `view` is the URL it answers; `key` also counts refreshes after a decision. */
type Result = { view: string; key: string } & (
  | { data: ContentReportsPage; error?: never }
  | { error: ApiError; data?: never }
);

/** After a decision the list is fetched again, then the next report opens (A9). */
type PendingNext = { before: ContentReport[]; resolvedId: string; goneNotice?: string };

function toApiError(err: unknown): ApiError {
  return err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again.");
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

/** M-07 · Admin queue of content reports (GEN-09, GEN-10). Status, type and page live in the URL. */
export function ContentReportsView({ query }: { query: ListContentReportsQuery }) {
  const router = useRouter();
  const { toast } = useToast();
  const view = buildContentReportsHref(query);
  const [version, setVersion] = useState(0);
  const key = `${view}#${version}`;
  const [result, setResult] = useState<Result | null>(null);
  const [shownQuery, setShownQuery] = useOptimistic(query);
  const [isNavigating, startTransition] = useTransition();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string>();
  const [decisionError, setDecisionError] = useState<{ reportId: string; message: string } | null>(null);
  const [pending, setPending] = useState<ResolutionAction | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [statusCounts, setStatusCounts] = useState<Partial<Record<ContentReportStatus, number>>>({});

  const pendingNext = useRef<PendingNext | null>(null);
  const focusSelected = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const setSidebarCount = useSetSidebarCount();
  // The report open now, for a decision that settles after the admin moved on (J/K, filter, page).
  const selectedRef = useRef(selectedId);
  useEffect(() => {
    selectedRef.current = selectedId;
  });

  // Any move by the admin (or the auto-advance itself) cancels a pending auto-advance.
  const select = useCallback((id: string | null, focus = false) => {
    pendingNext.current = null;
    selectedRef.current = id;
    setSelectedId(id);
    setNote("");
    setNoteError(undefined);
    setDecisionError(null);
    focusSelected.current = focus;
  }, []);

  useEffect(() => {
    let live = true; // a newer query, refresh or retry makes this answer stale
    listReports(query)
      .then((data) => {
        if (!live) return;
        const lastPage = lastReportsPage(data.total, query.limit);
        if (query.page > lastPage) {
          router.replace(buildContentReportsHref({ ...query, page: lastPage }), { scroll: false });
          return;
        }
        const next = pendingNext.current;
        pendingNext.current = null;
        if (next) {
          const stillThere = data.items.some((r) => r.id === next.resolvedId);
          if (!stillThere) {
            if (next.goneNotice) toast({ title: next.goneNotice, tone: "warning" });
            select(nextSelectionAfter(next.before, data.items, next.resolvedId), true);
          }
        }
        if (query.status === "OPEN") setSidebarCount("openReports", data.total);
        if (!query.targetType) setStatusCounts((c) => ({ ...c, [query.status]: data.total }));
        setResult({ view, key, data });
      })
      .catch((err: unknown) => {
        if (!live) return;
        const error = toApiError(err);
        // api() already redirects an expired session; this is a cookie that no longer counts at all.
        if (error.code === "SESSION_EXPIRED") return;
        if (error.status === 401) {
          router.replace(`/sign-in?next=${encodeURIComponent(view)}`);
          return;
        }
        pendingNext.current = null;
        setResult({ view, key, error });
      });
    return () => {
      live = false;
    };
  }, [query, view, key, router, toast, select, setSidebarCount]);

  const viewLoading = isNavigating || result?.view !== view;
  const refreshing = !viewLoading && result?.key !== key;
  // The answer on screen: this view's, or while it loads the last list (an old error isn't kept).
  const shown = viewLoading && !result?.data ? null : result;
  const busy = viewLoading && Boolean(shown);
  const error = shown?.error;
  const items = useMemo(() => shown?.data?.items ?? [], [shown]);
  const total = shown?.data?.total;
  const selected = items.find((r) => r.id === selectedId) ?? null;

  // Move focus to the row that just opened (J/K, or the next report after a decision).
  useEffect(() => {
    if (!focusSelected.current || !selected) return;
    focusSelected.current = false;
    const row = rootRef.current?.querySelector<HTMLElement>('ul [aria-current="true"]');
    if (row && row.offsetParent !== null) row.focus();
    else document.getElementById(`report-${selected.id}-title`)?.focus();
  }, [selected]);

  // J/K move through the queue (A9). Not while typing, with a modifier, or while a dialog is open.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target) || document.querySelector("dialog[open]")) return;
      const k = e.key.toLowerCase();
      if ((k !== "j" && k !== "k") || items.length === 0) return;
      const index = items.findIndex((r) => r.id === selectedId);
      const nextIndex =
        index < 0 ? 0 : k === "j" ? Math.min(index + 1, items.length - 1) : Math.max(index - 1, 0);
      if (items[nextIndex].id === selectedId) return;
      e.preventDefault();
      select(items[nextIndex].id, true);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [items, selectedId, select]);

  const goTo = (next: ListContentReportsQuery) => {
    select(null);
    startTransition(() => {
      setShownQuery(next);
      router.push(buildContentReportsHref(next), { scroll: false });
    });
  };

  const refresh = () => setVersion((v) => v + 1);
  const retry = () => {
    setResult(null);
    refresh();
  };

  async function decide(action: ResolutionAction) {
    if (!selected || pending) return;
    const report = selected;
    setPending(action);
    setNoteError(undefined);
    setDecisionError(null);
    const stillOpen = () => selectedRef.current === report.id;
    try {
      await resolveReport(report.id, action, note);
      // Hidden or deleted content must leave the cached story pages (C-09, ISR) at once, not when their
      // timer runs out. A failure here falls back to that timer.
      if (action !== "DISMISSED" && report.targetType === "BLOG_POST") await storyChanged(report.targetId).catch(() => {});
      if (action !== "DISMISSED" && report.targetType === "COMMENT") await allStoriesChanged().catch(() => {});
      toast({ title: RESOLUTION_DONE[action], tone: "success" });
      setStatusCounts(({ OPEN }) => ({ OPEN })); // the resolved count grew; it's read again when shown
      if (stillOpen()) {
        setNote("");
        pendingNext.current = { before: items, resolvedId: report.id };
      }
      refresh();
    } catch (err) {
      if (err instanceof NoteTooLongError) {
        if (stillOpen()) setNoteError(err.message);
        return;
      }
      const apiError = toApiError(err);
      if (apiError.code === "SESSION_EXPIRED") return;
      if (apiError.status === 403) {
        setForbidden(true);
      } else if (apiError.status === 400) {
        if (stillOpen()) setNoteError(fieldErrors(apiError).note ?? apiError.message);
      } else if (apiError.status === 404 || apiError.status === 409) {
        // Already resolved, gone, or (409) a now-private itinerary that can only be dismissed.
        setDecisionError({ reportId: report.id, message: apiError.message });
        if (stillOpen()) {
          pendingNext.current = {
            before: items,
            resolvedId: report.id,
            goneNotice: apiError.status === 404 ? "This report no longer exists" : apiError.message,
          };
        }
        refresh();
      } else {
        setDecisionError({ reportId: report.id, message: apiError.message });
      }
    } finally {
      setPending(null);
    }
  }

  if (forbidden || error?.status === 403) {
    return <NoAccess description="Only administrators can review content reports." homeHref="/manage" />;
  }

  const statusWord = shownQuery.status === "OPEN" ? "open" : "resolved";
  const about = shownQuery.targetType ? ` about ${TARGET_TYPE_PLURALS[shownQuery.targetType]}` : "";
  let countText = "";
  if (viewLoading) countText = "Loading reports…";
  else if (total !== undefined) countText = `${total.toLocaleString("en")} ${statusWord} ${total === 1 ? "report" : "reports"}${about}`;
  const segmentLabel = (status: ContentReportStatus, label: string) =>
    statusCounts[status] === undefined ? label : `${label} (${statusCounts[status].toLocaleString("en")})`;

  // Status and type sit in the header (as in M-18 and M-17), so they stay while the list is empty or failed.
  const views = (
    <div className={styles.views}>
      <SegmentedControl<ContentReportStatus>
        legend="Show"
        name="report-status"
        options={[
          { value: "OPEN", label: segmentLabel("OPEN", "Open") },
          { value: "RESOLVED", label: segmentLabel("RESOLVED", "Resolved") },
        ]}
        value={shownQuery.status}
        onChange={(status) => goTo({ ...shownQuery, status, page: 1 })}
      />
      <Select
        label="Content type"
        required={false}
        options={TYPE_OPTIONS}
        value={shownQuery.targetType ?? ""}
        onChange={(e) =>
          goTo({ ...shownQuery, targetType: (e.target.value || undefined) as ReportTargetType | undefined, page: 1 })
        }
      />
    </div>
  );

  // Whole-inbox states as in M-18: one loading, error and empty treatment for every A9 inbox.
  let body: ReactNode;
  if (!shown) {
    body = <LoadingState label="Loading reports" />;
  } else if (error) {
    body = (
      <ErrorState
        scene={error.code === "NETWORK_ERROR" ? "offline" : "serverError"}
        title="We couldn't load reports"
        description={error.code === "NETWORK_ERROR" ? error.message : undefined}
        onRetry={retry}
      />
    );
  } else if (items.length === 0) {
    body = shownQuery.targetType ? (
      <EmptyState
        compact
        icon="flag"
        title={`No ${statusWord} reports about ${TARGET_TYPE_PLURALS[shownQuery.targetType]}`}
        description="Other kinds of content may still have reports."
        actions={<Button onClick={() => goTo({ ...shownQuery, targetType: undefined, page: 1 })}>Show all content</Button>}
      />
    ) : shownQuery.status === "OPEN" ? (
      <EmptyState compact icon="check" title="No open reports" description="When travelers report a story, comment, review or itinerary, it appears here." />
    ) : (
      <EmptyState compact icon="flag" title="No resolved reports yet" description="Reports you resolve are kept here." />
    );
  } else {
    const page = shown.data?.page ?? 1;
    const list = [
      ...items.map((report) => (
        <InboxItem
          key={report.id}
          icon={TYPE_ICON[report.targetType]}
          title={`${REASON_LABELS[report.reason]} · ${TARGET_TYPE_LABELS[report.targetType]}`}
          meta={excerptPreview(report.targetExcerpt)}
          time={shortDate(report.createdAt)}
          selected={report.id === selectedId}
          onSelect={() => select(report.id, true)}
        />
      )),
      ...(total && total > shownQuery.limit
        ? [
            <li key="pages" className={styles.pager}>
              <Pagination page={page} pageSize={shownQuery.limit} total={total} onPageChange={(next) => goTo({ ...shownQuery, page: next })} />
            </li>,
          ]
        : []),
    ];
    body = (
      <InboxLayout
        listLabel={LIST_LABEL}
        list={list}
        detail={
          selected ? (
            <ReportDetail
              report={selected}
              onBack={() => {
                const index = items.findIndex((r) => r.id === selected.id);
                select(null);
                // Back to the row it came from (on phones the list was hidden until now).
                requestAnimationFrame(() => rootRef.current?.querySelectorAll("ul > li")[index]?.querySelector<HTMLElement>("button")?.focus());
              }}
            />
          ) : (
            <EmptyState
              compact
              icon="inbox"
              title="Choose a report"
              description="Pick a report from the list to see what was reported and resolve it. J and K move through the list."
            />
          )
        }
        decision={
          selected?.status === "OPEN" ? (
            <ReportDecisionBar
              note={note}
              onNoteChange={(value) => {
                setNote(value);
                setNoteError(undefined);
              }}
              noteError={noteError}
              error={decisionError?.reportId === selected.id ? decisionError.message : undefined}
              pending={pending}
              disabled={refreshing}
              onDecide={(action) => void decide(action)}
              onRequestDelete={() => setConfirmDelete(true)}
            />
          ) : undefined
        }
        hasSelection={Boolean(selected)}
      />
    );
  }

  return (
    <div ref={rootRef} className={styles.page}>
      <PageHeader
        density="compact"
        title="Content reports"
        meta={
          <span className={styles.metaRow}>
            <span role="status">{countText}</span>
            {refreshing ? <Spinner size={16} label="Updating reports" /> : null}
          </span>
        }
        views={views}
      />
      {/* While the next view or page loads, the last list stays on screen (07-motion), marked busy. */}
      <div className={styles.inbox} aria-busy={busy || undefined}>
        {body}
      </div>
      <ConfirmDialog
        open={confirmDelete && Boolean(selected)}
        tone="destructive"
        kicker={selected ? TARGET_TYPE_LABELS[selected.targetType] : undefined}
        title={`Delete this ${selected ? TARGET_TYPE_LABELS[selected.targetType].toLowerCase() : "content"}?`}
        body={
          <>
            It is deleted for good and can&apos;t be restored.
            {selected?.targetType === "BLOG_POST" ? " Its comments and likes are deleted with it." : ""} Any other open
            reports about it are resolved as deleted, and its owner is notified.
          </>
        }
        confirmLabel="Delete content"
        busyLabel="Deleting…"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          await decide("DELETED");
          setConfirmDelete(false);
        }}
      />
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useOptimistic, useRef, useState, useTransition, type ReactNode } from "react";
import { EmptyState } from "@/src/components/brand";
import { InboxItem, InboxLayout, NoAccess, PageHeader, Pagination } from "@/src/components/layouts";
import {
  Alert,
  Button,
  ConfirmDialog,
  SegmentedControl,
  Select,
  Skeleton,
  SkeletonGroup,
  Spinner,
  useToast,
  type IconName,
} from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { formatDate } from "@/src/lib/format";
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

  const pendingNext = useRef<PendingNext | null>(null);
  const focusSelected = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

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
            setSelectedId(nextSelectionAfter(next.before, data.items, next.resolvedId));
            focusSelected.current = true;
          }
        }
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
  }, [query, view, key, router, toast]);

  const viewLoading = isNavigating || result?.view !== view;
  const refreshing = !viewLoading && result?.key !== key;
  const error = viewLoading ? undefined : result?.error;
  const loadedItems = result?.data?.items;
  const items = useMemo(() => (viewLoading ? [] : (loadedItems ?? [])), [viewLoading, loadedItems]);
  const total = result?.data?.total;
  const selected = items.find((r) => r.id === selectedId) ?? null;

  // Move focus to the row that just opened (J/K, or the next report after a decision).
  useEffect(() => {
    if (!focusSelected.current || !selected) return;
    focusSelected.current = false;
    rootRef.current?.querySelector<HTMLElement>('ul [aria-current="true"]')?.focus();
  }, [selected]);

  const select = useCallback((id: string | null, focus = false) => {
    setSelectedId(id);
    setNote("");
    setNoteError(undefined);
    setDecisionError(null);
    focusSelected.current = focus;
  }, []);

  // J/K move through the queue (A9). Not while typing, with a modifier, or while a dialog is open.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (confirmDelete || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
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
  }, [items, selectedId, confirmDelete, select]);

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
    try {
      await resolveReport(report.id, action, note);
      toast({ title: RESOLUTION_DONE[action], tone: "success" });
      setNote("");
      pendingNext.current = { before: items, resolvedId: report.id };
      refresh();
    } catch (err) {
      if (err instanceof NoteTooLongError) {
        setNoteError(err.message);
        return;
      }
      const apiError = toApiError(err);
      if (apiError.code === "SESSION_EXPIRED") return;
      if (apiError.status === 403) {
        setForbidden(true);
      } else if (apiError.status === 400) {
        setNoteError(fieldErrors(apiError).note ?? apiError.message);
      } else if (apiError.status === 404 || apiError.status === 409) {
        // Already resolved, gone, or (409) a now-private itinerary that can only be dismissed.
        setDecisionError({ reportId: report.id, message: apiError.message });
        pendingNext.current = {
          before: items,
          resolvedId: report.id,
          goneNotice: apiError.status === 404 ? "This report no longer exists" : apiError.message,
        };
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
  let countText = "";
  if (viewLoading) countText = "Loading reports…";
  else if (total !== undefined) countText = `${total.toLocaleString()} ${statusWord} ${total === 1 ? "report" : "reports"}`;

  const listHeader = (
    <div className={styles.listControls}>
      <SegmentedControl<ContentReportStatus>
        legend="Report status"
        name="report-status"
        options={[
          { value: "OPEN", label: "Open" },
          { value: "RESOLVED", label: "Resolved" },
        ]}
        value={shownQuery.status}
        onChange={(status) => goTo({ ...shownQuery, status, page: 1 })}
      />
      <Select
        label="Content type"
        optional
        options={TYPE_OPTIONS}
        value={shownQuery.targetType ?? ""}
        onChange={(e) =>
          goTo({ ...shownQuery, targetType: (e.target.value || undefined) as ReportTargetType | undefined, page: 1 })
        }
      />
      <p className={styles.shortcutHint}>
        Press <kbd>J</kbd> and <kbd>K</kbd> to move through the list.
      </p>
    </div>
  );

  let list: ReactNode;
  if (viewLoading || (!result && !error)) {
    list = (
      <li>
        <SkeletonGroup label="Loading reports" className={styles.skeletons}>
          {Array.from({ length: 5 }, (_, i) => (
            <span key={i} className={styles.skeletonRow}>
              <Skeleton width={32} height={32} radius="pill" />
              <span className={styles.skeletonText}>
                <Skeleton width="60%" />
                <Skeleton width="85%" height={10} />
              </span>
            </span>
          ))}
        </SkeletonGroup>
      </li>
    );
  } else if (error) {
    list = (
      <li className={styles.listState}>
        <Alert
          tone="danger"
          title="Couldn't load reports"
          action={
            <Button size="sm" variant="secondary" onClick={retry}>
              Try again
            </Button>
          }
        >
          {error.message}
        </Alert>
      </li>
    );
  } else if (items.length === 0) {
    list = (
      <li className={styles.listState}>
        {shownQuery.targetType ? (
          <EmptyState
            compact
            icon="flag"
            title={`No ${statusWord} reports about ${TARGET_TYPE_PLURALS[shownQuery.targetType]}`}
            description="Other kinds of content may still have reports."
            actions={
              <Button variant="secondary" onClick={() => goTo({ ...shownQuery, targetType: undefined, page: 1 })}>
                Show all content
              </Button>
            }
          />
        ) : shownQuery.status === "OPEN" ? (
          <EmptyState
            compact
            icon="flag"
            title="No open reports"
            description="When travelers report a story, comment, review or itinerary, it appears here."
          />
        ) : (
          <EmptyState compact icon="flag" title="No resolved reports yet" description="Reports you resolve are kept here." />
        )}
      </li>
    );
  } else {
    list = items.map((report) => (
      <InboxItem
        key={report.id}
        icon={TYPE_ICON[report.targetType]}
        title={`${REASON_LABELS[report.reason]} · ${TARGET_TYPE_LABELS[report.targetType]}`}
        meta={excerptPreview(report.targetExcerpt)}
        time={formatDate(report.createdAt, "UTC")}
        selected={report.id === selectedId}
        onSelect={() => select(report.id)}
      />
    ));
  }

  const detail = selected ? (
    <ReportDetail report={selected} onBack={() => select(null)} />
  ) : (
    <div className={styles.noSelection}>
      <EmptyState
        compact
        icon="inbox"
        title="Choose a report to review"
        description="Its content, the reason and your options to resolve it appear here."
      />
    </div>
  );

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
      />
      <InboxLayout
        listLabel={LIST_LABEL}
        listHeader={listHeader}
        list={list}
        listFooter={
          !viewLoading && total && total > shownQuery.limit ? (
            <Pagination
              page={shownQuery.page}
              pageSize={shownQuery.limit}
              total={total}
              onPageChange={(page) => goTo({ ...shownQuery, page })}
            />
          ) : null
        }
        detail={detail}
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

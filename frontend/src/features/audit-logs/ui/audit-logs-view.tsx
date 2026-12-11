"use client";

import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import { EmptyState } from "@/src/components/brand";
import {
  DataTable,
  DataTableLayout,
  NoAccess,
  PageHeader,
  Pagination,
  type Column,
} from "@/src/components/layouts";
import { Alert, Button, Spinner } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { formatDate, formatTime } from "@/src/lib/format";
import { createListAuditLogsUseCase } from "../application/list-audit-logs.use-case";
import {
  buildAuditLogsHref,
  formatAuditActionLabel,
  formatAuditActorPrimary,
  formatAuditRoleLabel,
  formatTargetTypeLabel,
  lastAuditLogsPage,
} from "../domain/audit-log.rules";
import type { AuditLogEntry, AuditLogsPage, ListAuditLogsQuery } from "../domain/audit-log.types";
import { createAuditLogsHttpGateway } from "../infrastructure/audit-log.http-gateway";
import { AuditLogDrawer } from "./audit-log-drawer";
import { AuditLogsFilters, type AuditLogsFilterValues } from "./audit-logs-filters";
import styles from "./audit-logs-view.module.css";

const listAuditLogs = createListAuditLogsUseCase(createAuditLogsHttpGateway(api));

/** What one fetch returned; `view` is the URL it answers. */
type Result = { view: string } & (
  | { data: AuditLogsPage; error?: never }
  | { error: ApiError; data?: never }
);

const COLUMNS: Column<AuditLogEntry>[] = [
  {
    id: "action",
    header: "Action",
    primary: true,
    width: "220px",
    cell: (row) => formatAuditActionLabel(row.action),
  },
  {
    id: "actor",
    header: "Actor",
    width: "240px",
    cell: (row) => (
      <div className={styles.cellStack}>
        <span>{formatAuditActorPrimary(row.actor)}</span>
        <span className={styles.cellMeta}>
          {formatAuditRoleLabel(row.actor.role)}
          {row.actor.email ? ` · ${row.actor.email}` : ""}
        </span>
      </div>
    ),
  },
  {
    id: "target",
    header: "Target",
    width: "260px",
    cell: (row) => (
      <div className={styles.cellStack}>
        <span>{row.targetName ?? formatTargetTypeLabel(row.targetType)}</span>
        {row.targetName ? <span className={styles.cellMeta}>{formatTargetTypeLabel(row.targetType)}</span> : null}
        <span className={`${styles.cellMeta} ${styles.fullId} dg-mono`}>{row.targetId ?? "—"}</span>
      </div>
    ),
  },
  {
    id: "createdAt",
    header: "Time (UTC)",
    align: "end",
    width: "190px",
    cell: (row) => (
      <div className={styles.cellStack}>
        <span>{formatDate(row.createdAt, "UTC")}</span>
        <span className={`${styles.cellMeta} dg-mono dg-tnum`}>
          {formatTime(row.createdAt, "UTC")} UTC
        </span>
      </div>
    ),
  },
];

/** M-08 · Read-only admin audit logs. The filters and page live in the URL; `query` is that URL, parsed. */
export function AuditLogsView({ query }: { query: ListAuditLogsQuery }) {
  const router = useRouter();
  const view = buildAuditLogsHref(query);
  const [result, setResult] = useState<Result | null>(null);
  const [version, setVersion] = useState(0);
  const [selectedEntry, setSelectedEntry] = useState<AuditLogEntry | null>(null);
  // The controls move at once, and a second quick change builds on the first.
  const [shownQuery, setShownQuery] = useOptimistic(query);
  const [isNavigating, startTransition] = useTransition();

  useEffect(() => {
    let live = true; // a newer query or retry makes this answer stale
    listAuditLogs(query)
      .then((data) => {
        if (!live) return;
        const lastPage = lastAuditLogsPage(data.total, query.limit);
        if (query.page > lastPage) {
          router.replace(buildAuditLogsHref({ ...query, page: lastPage }));
          return;
        }
        setResult({ view, data });
      })
      .catch((err: unknown) => {
        if (!live) return;
        const error =
          err instanceof ApiError
            ? err
            : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again.");
        // api() already redirects an expired session; this is a cookie that no longer counts at all.
        if (error.code === "SESSION_EXPIRED") return;
        if (error.status === 401) {
          router.replace(`/sign-in?next=${encodeURIComponent(view)}`);
          return;
        }
        setResult({ view, error });
      });
    return () => {
      live = false;
    };
  }, [query, view, version, router]);

  const goTo = (next: ListAuditLogsQuery) => {
    startTransition(() => {
      setShownQuery(next);
      router.push(buildAuditLogsHref(next), { scroll: false });
    });
  };
  const applyFilters = (filters: AuditLogsFilterValues) =>
    goTo({ ...filters, page: 1, limit: shownQuery.limit });

  const retry = () => {
    setResult(null);
    setVersion((v) => v + 1);
  };

  const isLoading = isNavigating || result?.view !== view;
  const error = isLoading ? undefined : result?.error;
  // While loading, the last total keeps the pagination (and keyboard focus on it) in place.
  const total = result?.data?.total;

  if (error?.status === 403) {
    return (
      <NoAccess
        description="Only administrators can view the platform audit log."
        homeHref="/manage"
      />
    );
  }

  const hasFilters = Boolean(
    query.action ||
      query.targetType ||
      query.actorUserId ||
      query.targetId ||
      query.from ||
      query.to,
  );

  let countText = "";
  if (isLoading) countText = "Loading audit logs…";
  else if (total !== undefined) {
    countText = `${total.toLocaleString()} ${total === 1 ? "entry" : "entries"}`;
  }

  return (
    <DataTableLayout
      header={
        <PageHeader
          density="compact"
          title="Audit logs"
          meta={
            <span className={styles.metaRow}>
              <span>{countText}</span>
              {isLoading ? <Spinner size={16} label="Updating audit logs" /> : null}
            </span>
          }
        />
      }
      toolbar={
        <AuditLogsFilters
          query={shownQuery}
          serverErrors={fieldErrors(error)}
          onApply={applyFilters}
        />
      }
      pagination={
        total ? (
          <Pagination
            page={shownQuery.page}
            pageSize={shownQuery.limit}
            total={total}
            onPageChange={(page) => goTo({ ...shownQuery, page })}
          />
        ) : null
      }
      drawer={
        <AuditLogDrawer entry={selectedEntry} onClose={() => setSelectedEntry(null)} />
      }
    >
      {error ? (
        <Alert
          tone="danger"
          title="Couldn't load audit logs"
          action={
            error.status === 400 ? undefined : (
              <Button size="sm" variant="secondary" onClick={retry}>
                Try again
              </Button>
            )
          }
        >
          {error.message}
        </Alert>
      ) : (
        <div className={styles.tableWrap}>
          <DataTable
            caption="Admin audit logs"
            columns={COLUMNS}
            rows={result?.data?.items ?? []}
            getRowId={(row) => row.id}
            loading={isLoading}
            onRowOpen={(row) => setSelectedEntry(row)}
            empty={
              hasFilters ? (
                <EmptyState
                  compact
                  icon="file"
                  title="No matching audit entries"
                  description="Try clearing or adjusting your filters to see older actions."
                  actions={
                    <Button variant="secondary" onClick={() => applyFilters({})}>
                      Clear filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  compact
                  icon="file"
                  title="No audit entries yet"
                  description="Administrative actions such as account suspensions, provider changes, and password resets appear here."
                />
              )
            }
          />
        </div>
      )}
    </DataTableLayout>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyState } from "@/src/components/brand";
import {
  DataTable,
  DataTableLayout,
  PageHeader,
  Pagination,
  type Column,
} from "@/src/components/layouts";
import { Alert, Button, Spinner } from "@/src/components/ui";
import { api } from "@/src/lib/api";
import { formatDate, formatTime } from "@/src/lib/format";
import {
  createListAuditLogsUseCase,
  type ListAuditLogsResult,
} from "../application/list-audit-logs.use-case";
import {
  DEFAULT_AUDIT_LOGS_LIMIT,
  formatAuditActionLabel,
  formatAuditActorPrimary,
  formatAuditRoleLabel,
  formatShortObjectId,
  formatTargetTypeLabel,
  normalizeAuditLogsQuery,
} from "../domain/audit-log.rules";
import type {
  AuditLogEntry,
  AuditLogsPage,
  ListAuditLogsQuery,
} from "../domain/audit-log.types";
import { AuditLogsError } from "../infrastructure/audit-log.errors";
import { createAuditLogsHttpGateway } from "../infrastructure/audit-log.http-gateway";
import { AuditLogDrawer } from "./audit-log-drawer";
import { AuditLogsFilters } from "./audit-logs-filters";
import styles from "./audit-logs-view.module.css";

function buildAuditLogsHref(query: ListAuditLogsQuery): string {
  const params = new URLSearchParams();
  if (query.action) params.set("action", query.action);
  if (query.targetType) params.set("targetType", query.targetType);
  if (query.actorUserId) params.set("actorUserId", query.actorUserId);
  if (query.targetId) params.set("targetId", query.targetId);
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.page > 1) params.set("page", String(query.page));
  const qs = params.toString();
  return qs ? `/manage/audit-logs?${qs}` : "/manage/audit-logs";
}

function queryKey(query: ListAuditLogsQuery): string {
  return JSON.stringify([
    query.action ?? "",
    query.targetType ?? "",
    query.actorUserId ?? "",
    query.targetId ?? "",
    query.from ?? "",
    query.to ?? "",
    query.page,
    query.limit,
  ]);
}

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
    width: "210px",
    cell: (row) => (
      <div className={styles.cellStack}>
        <span>{formatTargetTypeLabel(row.targetType)}</span>
        <span className={`${styles.cellMeta} dg-mono`}>
          {formatShortObjectId(row.targetId)}
        </span>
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

export type AuditLogsViewProps = {
  initialData: AuditLogsPage;
  initialQuery: ListAuditLogsQuery;
};

/** M-08 · Read-only admin audit logs viewer with URL-synced filters, detail drawer, and prefetch. */
export function AuditLogsView({ initialData, initialQuery }: AuditLogsViewProps) {
  const [data, setData] = useState<AuditLogsPage>(initialData);
  const [query, setQuery] = useState<ListAuditLogsQuery>(initialQuery);
  const [selectedEntry, setSelectedEntry] = useState<AuditLogEntry | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const cacheRef = useRef<Map<string, AuditLogsPage>>(
    new Map([[queryKey(initialQuery), initialData]]),
  );
  const inFlightRef = useRef<Map<string, Promise<ListAuditLogsResult>>>(new Map());
  const requestSeqRef = useRef(0);

  const listAuditLogs = useMemo(
    () => createListAuditLogsUseCase(createAuditLogsHttpGateway(api)),
    [],
  );

  const loadQuery = useCallback(
    async (next: ListAuditLogsQuery, options?: { pushHistory?: boolean }) => {
      const key = queryKey(next);
      const cached = cacheRef.current.get(key);
      const requestId = ++requestSeqRef.current;

      setQuery(next);
      setLoadError(null);

      if (options?.pushHistory) {
        window.history.pushState(null, "", buildAuditLogsHref(next));
      }

      if (cached) {
        setData(cached);
        setIsLoading(false);
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
        setIsRefreshing(false);
      }

      try {
        const pending = !cached ? inFlightRef.current.get(key) : undefined;
        const fresh = await (pending ?? listAuditLogs(next));
        if (requestId !== requestSeqRef.current) return;
        cacheRef.current.set(key, fresh);
        setData(fresh);
      } catch (err) {
        if (requestId !== requestSeqRef.current) return;
        setLoadError(
          err instanceof AuditLogsError
            ? err.message
            : "We couldn't load audit logs right now. Please try again.",
        );
      } finally {
        if (requestId === requestSeqRef.current) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [listAuditLogs],
  );

  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      const parsed = normalizeAuditLogsQuery({
        action: params.get("action") ?? undefined,
        targetType: params.get("targetType") ?? undefined,
        actorUserId: params.get("actorUserId") ?? undefined,
        targetId: params.get("targetId") ?? undefined,
        from: params.get("from") ?? undefined,
        to: params.get("to") ?? undefined,
        page: params.get("page") ?? undefined,
        limit: params.get("limit") ?? String(DEFAULT_AUDIT_LOGS_LIMIT),
      });
      void loadQuery(parsed);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [loadQuery]);

  useEffect(() => {
    if (isLoading || loadError || query.page * query.limit >= data.total) return;

    const nextQuery: ListAuditLogsQuery = { ...query, page: query.page + 1 };
    const nextKey = queryKey(nextQuery);
    if (cacheRef.current.has(nextKey) || inFlightRef.current.has(nextKey)) return;

    const promise = listAuditLogs(nextQuery)
      .then((res) => {
        cacheRef.current.set(nextKey, res);
        return res;
      })
      .finally(() => {
        inFlightRef.current.delete(nextKey);
      });
    promise.catch(() => undefined);
    inFlightRef.current.set(nextKey, promise);
  }, [data.total, isLoading, listAuditLogs, loadError, query]);

  const applyFilters = (filters: Omit<ListAuditLogsQuery, "page" | "limit">) => {
    void loadQuery({ ...filters, page: 1, limit: query.limit }, { pushHistory: true });
  };

  const resetFilters = () => {
    void loadQuery({ page: 1, limit: query.limit }, { pushHistory: true });
  };

  const countText = `${data.total.toLocaleString()} ${data.total === 1 ? "entry" : "entries"}`;
  const hasFilters = Boolean(
    query.action ||
      query.targetType ||
      query.actorUserId ||
      query.targetId ||
      query.from ||
      query.to,
  );

  return (
    <DataTableLayout
      header={
        <PageHeader
          density="compact"
          title="Audit logs"
          meta={
            <span className={styles.metaRow}>
              <span>{isLoading ? "Loading audit logs…" : countText}</span>
              {isLoading || isRefreshing ? (
                <Spinner size={16} label="Updating audit logs" />
              ) : null}
            </span>
          }
        />
      }
      toolbar={
        <AuditLogsFilters
          key={queryKey({ ...query, page: 1 })}
          query={query}
          onApply={applyFilters}
          onReset={resetFilters}
        />
      }
      pagination={
        data.total > 0 ? (
          <Pagination
            page={query.page}
            pageSize={query.limit}
            total={data.total}
            onPageChange={(nextPage) =>
              void loadQuery({ ...query, page: nextPage }, { pushHistory: true })
            }
          />
        ) : null
      }
      drawer={
        <AuditLogDrawer entry={selectedEntry} onClose={() => setSelectedEntry(null)} />
      }
    >
      {loadError ? (
        <Alert
          tone="danger"
          title="Couldn't load audit logs"
          className={styles.errorBanner}
          action={
            <Button size="sm" variant="secondary" onClick={() => void loadQuery(query)}>
              Try again
            </Button>
          }
        >
          {loadError}
        </Alert>
      ) : null}
      <div className={styles.tableWrap}>
        <DataTable
          caption="Admin audit logs"
          columns={COLUMNS}
          rows={data.items}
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
                  <Button variant="secondary" onClick={resetFilters}>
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
    </DataTableLayout>
  );
}

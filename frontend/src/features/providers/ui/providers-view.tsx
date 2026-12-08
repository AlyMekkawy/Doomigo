"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useOptimistic, useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from "react";
import { EmptyState } from "@/src/components/brand";
import { DataTable, DataTableLayout, NoAccess, PageHeader, Pagination, type Column } from "@/src/components/layouts";
import { Alert, Badge, Button, ButtonLink, ConfirmDialog, Icon, Select, Spinner, TextArea, useToast } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { cx } from "@/src/lib/cx";
import { formatDate } from "@/src/lib/format";
import { createChangeProviderStatusUseCase, ReasonTooLongError } from "../application/change-provider-status.use-case";
import { createListProvidersUseCase } from "../application/list-providers.use-case";
import {
  buildProvidersHref,
  hasProviderFilters,
  lastProvidersPage,
  MAX_QUERY_LENGTH,
  MAX_REASON_LENGTH,
  PROVIDER_KIND_LABELS,
  providerStatusDisplay,
  statusChangeCopy,
} from "../domain/provider.rules";
import type {
  ListProvidersQuery,
  ProviderKind,
  ProviderRow,
  ProvidersPage,
  ProviderStatusFilter,
  StatusAction,
} from "../domain/provider.types";
import { createProvidersHttpGateway } from "../infrastructure/providers.http-gateway";
import { ProviderDrawer } from "./provider-drawer";
import styles from "./providers-view.module.css";

const gateway = createProvidersHttpGateway(api);
const listProviders = createListProvidersUseCase(gateway);
const changeProviderStatus = createChangeProviderStatusUseCase(gateway);

const NEW_PROVIDER_HREF = "/manage/providers/new";

const STATUS_VIEWS: Array<{ status: ProviderStatusFilter | undefined; label: string }> = [
  { status: undefined, label: "All" },
  { status: "ACTIVE", label: "Active" },
  { status: "INACTIVE", label: "Inactive" },
];

const TYPE_OPTIONS = [
  { value: "", label: "All types" },
  { value: "hotel", label: "Hotels" },
  { value: "airline", label: "Airlines" },
];

const COLUMNS: Column<ProviderRow>[] = [
  { id: "name", header: "Name", primary: true, cell: (row) => row.name },
  {
    id: "type",
    header: "Type",
    width: "160px",
    cell: (row) => (
      <span className={styles.typeCell}>
        <Icon name={row.type === "hotel" ? "hotel" : "plane"} size={16} className={styles.typeIcon} />
        {PROVIDER_KIND_LABELS[row.type]}
      </span>
    ),
  },
  {
    id: "status",
    header: "Status",
    width: "140px",
    cell: (row) => {
      const s = providerStatusDisplay(row.isActive);
      return <Badge tone={s.tone}>{s.label}</Badge>;
    },
  },
  {
    id: "createdAt",
    header: "Added",
    width: "170px",
    align: "end",
    cell: (row) => (row.createdAt ? formatDate(row.createdAt, "UTC") : <span className={styles.muted}>Not recorded</span>),
  },
];

/** What one fetch returned. `view` is the URL it answers; `key` also counts refreshes after a status change. */
type Result = { view: string; key: string } & (
  | { data: ProvidersPage; error?: never }
  | { error: ApiError; data?: never }
);

type PendingChange = { provider: ProviderRow; action: StatusAction };

function toApiError(err: unknown): ApiError {
  return err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again.");
}

/** M-06 · Admin list of hotels and airlines with deactivate and reactivate (ACC-15). Filters live in the URL. */
export function ProvidersView({ query }: { query: ListProvidersQuery }) {
  const router = useRouter();
  const { toast } = useToast();
  const view = buildProvidersHref(query);
  const [version, setVersion] = useState(0);
  const key = `${view}#${version}`;
  const [result, setResult] = useState<Result | null>(null);
  const [shownQuery, setShownQuery] = useOptimistic(query);
  const [isNavigating, startTransition] = useTransition();

  const [search, setSearch] = useState(query.q ?? "");
  const [syncedQ, setSyncedQ] = useState(query.q ?? "");
  const [opened, setOpened] = useState<ProviderRow | null>(null);
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const [dialogError, setDialogError] = useState<string>();
  const [forbidden, setForbidden] = useState(false);

  const tablePanelId = useId();
  const searchInputId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const panelRef = useRef<HTMLDivElement>(null);

  // The applied search changed (Back, a sidebar link, Clear filters): show it in the box.
  if ((query.q ?? "") !== syncedQ) {
    setSyncedQ(query.q ?? "");
    setSearch(query.q ?? "");
  }

  // A fresh list answer: keep the open drawer in step with its row (another admin may have changed it).
  const [syncedData, setSyncedData] = useState(result?.data);
  if (result?.data !== syncedData) {
    setSyncedData(result?.data);
    const fresh = opened && result?.data?.items.find((r) => r.id === opened.id);
    if (fresh) setOpened(fresh);
  }

  useEffect(() => {
    let live = true; // a newer query, refresh or retry makes this answer stale
    listProviders(query)
      .then((data) => {
        if (!live) return;
        const lastPage = lastProvidersPage(data.total, query.limit);
        if (query.page > lastPage) {
          router.replace(buildProvidersHref({ ...query, page: lastPage }), { scroll: false });
          return;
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
        setResult({ view, key, error });
      });
    return () => {
      live = false;
    };
  }, [query, view, key, router]);

  const viewLoading = isNavigating || result?.view !== view;
  const refreshing = !viewLoading && result?.key !== key;
  const error = viewLoading ? undefined : result?.error;
  const rows = viewLoading ? [] : (result?.data?.items ?? []);
  const total = result?.data?.total;

  if (forbidden || error?.status === 403) {
    return <NoAccess description="Only administrators can manage hotels and airlines." homeHref="/manage" />;
  }

  const goTo = (next: ListProvidersQuery) => {
    startTransition(() => {
      setShownQuery(next);
      router.push(buildProvidersHref(next), { scroll: false });
    });
  };
  const refresh = () => setVersion((v) => v + 1);

  // The drawer's row may have left this view (deactivated on the Active tab, or deleted): the
  // native dialog would hand focus back to a removed row button, so land on the table instead.
  function closeDrawer() {
    const gone = opened && !rows.some((r) => r.id === opened.id && r.type === opened.type);
    setOpened(null);
    if (gone) requestAnimationFrame(() => panelRef.current?.focus());
  }
  const retry = () => {
    setResult(null);
    refresh();
  };

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    goTo({ ...shownQuery, q: search.trim() || undefined, page: 1 });
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = STATUS_VIEWS.findIndex((v) => v.status === shownQuery.status);
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % STATUS_VIEWS.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + STATUS_VIEWS.length) % STATUS_VIEWS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = STATUS_VIEWS.length - 1;
    else return;
    event.preventDefault();
    tabRefs.current[next]?.focus();
    goTo({ ...shownQuery, status: STATUS_VIEWS[next].status, page: 1 });
  }

  function requestChange(provider: ProviderRow, action: StatusAction) {
    setPending({ provider, action });
    setReason("");
    setReasonError(undefined);
    setDialogError(undefined);
  }

  async function confirmChange() {
    if (!pending) return;
    const { provider, action } = pending;
    const copy = statusChangeCopy(provider, action);
    setReasonError(undefined);
    setDialogError(undefined);
    try {
      const { isActive } = await changeProviderStatus(provider, action, reason);
      setPending(null);
      setOpened((current) => (current?.id === provider.id ? { ...current, isActive } : current));
      toast({ tone: "success", title: copy.doneTitle });
      refresh();
    } catch (err) {
      if (err instanceof ReasonTooLongError) {
        setReasonError(err.message);
        return;
      }
      const apiError = toApiError(err);
      if (apiError.code === "SESSION_EXPIRED") return;
      if (apiError.status === 401) {
        router.replace(`/sign-in?next=${encodeURIComponent(view)}`);
      } else if (apiError.status === 403) {
        setPending(null);
        setForbidden(true);
      } else if (apiError.status === 400) {
        setReasonError(fieldErrors(apiError).reason ?? apiError.message);
      } else if (apiError.status === 409) {
        // Someone else got there first: it is already in the wanted state. Keep the drawer, showing the truth.
        setPending(null);
        setOpened((current) => (current?.id === provider.id ? { ...current, isActive: action === "reactivate" } : current));
        toast({ tone: "info", title: copy.conflictTitle, description: "Someone else changed it first." });
        refresh();
      } else if (apiError.status === 404) {
        setPending(null);
        closeDrawer();
        toast({ tone: "warning", title: `${provider.name} no longer exists`, description: "The list has been updated." });
        refresh();
      } else {
        setDialogError(apiError.message);
      }
    }
  }

  const filtered = hasProviderFilters(shownQuery);
  let countText = "";
  if (viewLoading) countText = "Loading providers…";
  else if (total !== undefined) countText = `${total.toLocaleString()} ${total === 1 ? "provider" : "providers"}`;

  const copy = pending ? statusChangeCopy(pending.provider, pending.action) : null;

  return (
    <DataTableLayout
      header={
        <PageHeader
          density="compact"
          title="Providers"
          meta={
            <span className={styles.metaRow}>
              <span role="status">{countText}</span>
              {refreshing ? <Spinner size={16} label="Updating providers" /> : null}
            </span>
          }
          actions={
            <ButtonLink href={NEW_PROVIDER_HREF} variant="primary" iconStart="plus">
              New provider
            </ButtonLink>
          }
        />
      }
      views={
        // Not the shared Tabs: it renders each tab's panel itself, while DataTableLayout keeps the
        // table outside the views slot. The tabs control that one table region (tablePanelId).
        <div role="tablist" aria-label="Provider status" className={styles.tabs} onKeyDown={onTabKeyDown}>
          {STATUS_VIEWS.map((v, index) => {
            const active = v.status === shownQuery.status;
            return (
              <button
                key={v.label}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                type="button"
                role="tab"
                id={`${tablePanelId}-tab-${index}`}
                aria-controls={tablePanelId}
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className={cx(styles.tab, active && styles.tabActive)}
                onClick={() => goTo({ ...shownQuery, status: v.status, page: 1 })}
              >
                {v.label}
              </button>
            );
          })}
        </div>
      }
      toolbar={
        // One row aligned on the bottom edge, so the labelled Type select lines up with the search box.
        <div className={styles.toolbarRow}>
          <form className={styles.searchForm} onSubmit={onSearch} role="search" noValidate>
            {/* Not TextField: it always shows its label above the box; this toolbar needs it inline. */}
            <label htmlFor={searchInputId} className="dg-sr-only">
              Search by name
            </label>
            <input
              id={searchInputId}
              type="search"
              placeholder="Search by name"
              maxLength={MAX_QUERY_LENGTH}
              className={styles.searchInput}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Button type="submit" variant="secondary" iconStart="search">
              Search
            </Button>
            {shownQuery.q ? (
              <Button variant="ghost" onClick={() => goTo({ ...shownQuery, q: undefined, page: 1 })}>
                Clear
              </Button>
            ) : null}
          </form>
          <Select
            label="Type"
            optional
            className={styles.typeFilter}
            options={TYPE_OPTIONS}
            value={shownQuery.type ?? ""}
            onChange={(e) => goTo({ ...shownQuery, type: (e.target.value || undefined) as ProviderKind | undefined, page: 1 })}
          />
        </div>
      }
      pagination={
        !viewLoading && total !== undefined && total > shownQuery.limit ? (
          <Pagination
            page={shownQuery.page}
            pageSize={shownQuery.limit}
            total={total}
            onPageChange={(page) => goTo({ ...shownQuery, page })}
          />
        ) : null
      }
      drawer={
        <>
          <ProviderDrawer provider={opened} onClose={closeDrawer} onRequestChange={requestChange} />
          <ConfirmDialog
            open={Boolean(pending)}
            tone={pending?.action === "deactivate" ? "destructive" : "neutral"}
            kicker={pending ? PROVIDER_KIND_LABELS[pending.provider.type] : undefined}
            title={copy?.title ?? ""}
            body={
              copy ? (
                <>
                  <ul className={styles.effects}>
                    {copy.effects.map((effect) => (
                      <li key={effect}>{effect}</li>
                    ))}
                  </ul>
                  <TextArea
                    label="Reason"
                    optional
                    rows={3}
                    maxLength={MAX_REASON_LENGTH}
                    hint={`${reason.length}/${MAX_REASON_LENGTH}`}
                    help="Kept in the audit log only. The provider and travelers never see it."
                    value={reason}
                    error={reasonError}
                    onChange={(e) => {
                      setReason(e.target.value);
                      setReasonError(undefined);
                    }}
                  />
                </>
              ) : null
            }
            confirmLabel={copy?.confirmLabel ?? "Confirm"}
            busyLabel={copy?.busyLabel}
            error={dialogError}
            onCancel={() => setPending(null)}
            onConfirm={confirmChange}
          />
        </>
      }
    >
      <div ref={panelRef} tabIndex={-1} id={tablePanelId} role="tabpanel" aria-labelledby={`${tablePanelId}-tab-${STATUS_VIEWS.findIndex((v) => v.status === shownQuery.status)}`}>
        {error ? (
          <Alert
            tone="danger"
            title="Couldn't load providers"
            className={styles.errorBanner}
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
          <DataTable
            caption="Hotels and airlines"
            columns={COLUMNS}
            rows={rows}
            getRowId={(row) => `${row.type}:${row.id}`}
            loading={viewLoading}
            onRowOpen={(row) => setOpened(row)}
            empty={
              filtered ? (
                <EmptyState
                  compact
                  icon="building"
                  title="No matching providers"
                  description="Try another name, or clear the filters to see every hotel and airline."
                  actions={
                    <Button variant="secondary" onClick={() => goTo({ page: 1, limit: shownQuery.limit })}>
                      Clear filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  compact
                  icon="building"
                  title="No providers yet"
                  description="Add the first hotel or airline, then create a moderator account for it."
                />
              )
            }
          />
        )}
      </div>
    </DataTableLayout>
  );
}

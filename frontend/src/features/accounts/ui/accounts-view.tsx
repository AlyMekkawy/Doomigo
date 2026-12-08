"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useOptimistic, useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from "react";
import { EmptyState } from "@/src/components/brand";
import { DataTable, DataTableLayout, NoAccess, PageHeader, Pagination, type Column } from "@/src/components/layouts";
import { Alert, Button, ButtonLink, ConfirmDialog, Select, Spinner, StatusBadge, TextArea, useToast } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { cx } from "@/src/lib/cx";
import { formatDate } from "@/src/lib/format";
import {
  createChangeAccountStatusUseCase,
  createListAccountsUseCase,
  createResetPasswordUseCase,
  ReasonTooLongError,
} from "../application/accounts.use-cases";
import {
  actionCopy,
  buildAccountsHref,
  hasAccountFilters,
  lastAccountsPage,
  MAX_REASON_LENGTH,
  MAX_SEARCH_LENGTH,
  ROLE_LABELS,
  ROLES,
} from "../domain/account.rules";
import type {
  AccountAction,
  AccountRole,
  AccountRow,
  AccountsPage,
  AccountStatus,
  ListAccountsQuery,
} from "../domain/account.types";
import { createAccountsHttpGateway } from "../infrastructure/accounts.http-gateway";
import { AccountDrawer } from "./account-drawer";
import styles from "./accounts-view.module.css";

const gateway = createAccountsHttpGateway(api);
const listAccounts = createListAccountsUseCase(gateway);
const changeAccountStatus = createChangeAccountStatusUseCase(gateway);
const resetPassword = createResetPasswordUseCase(gateway);

const STATUS_VIEWS: Array<{ status: AccountStatus | undefined; label: string }> = [
  { status: undefined, label: "All" },
  { status: "ACTIVE", label: "Active" },
  { status: "SUSPENDED", label: "Suspended" },
  { status: "DEACTIVATED", label: "Deactivated" },
];

const ROLE_OPTIONS = [{ value: "", label: "All roles" }, ...ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))];

const COLUMNS: Column<AccountRow>[] = [
  { id: "name", header: "Name", primary: true, cell: (row) => row.name },
  { id: "email", header: "Email", width: "260px", cell: (row) => <span className={styles.email}>{row.email}</span> },
  { id: "role", header: "Role", width: "170px", cell: (row) => ROLE_LABELS[row.role] },
  { id: "status", header: "Status", width: "140px", cell: (row) => <StatusBadge kind="account" status={row.status} /> },
  {
    id: "registered",
    header: "Registered",
    align: "end",
    width: "160px",
    cell: (row) => (row.registeredAt ? formatDate(row.registeredAt, "UTC") : <span className={styles.muted}>Not recorded</span>),
  },
];

/** What one fetch returned. `view` is the URL it answers; `key` also counts refreshes after an action. */
type Result = { view: string; key: string } & ({ data: AccountsPage; error?: never } | { error: ApiError; data?: never });

type Pending = { account: AccountRow; action: AccountAction };

function toApiError(err: unknown): ApiError {
  return err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again.");
}

/** M-03 · Admin list of every account with suspend, reactivate and password reset (ACC-14/15/16, ACC-07a). */
export function AccountsView({ query }: { query: ListAccountsQuery }) {
  const router = useRouter();
  const { toast } = useToast();
  const view = buildAccountsHref(query);
  const [version, setVersion] = useState(0);
  const key = `${view}#${version}`;
  const [result, setResult] = useState<Result | null>(null);
  const [shownQuery, setShownQuery] = useOptimistic(query);
  const [isNavigating, startTransition] = useTransition();

  const [search, setSearch] = useState(query.search ?? "");
  const [syncedSearch, setSyncedSearch] = useState(query.search ?? "");
  const [opened, setOpened] = useState<AccountRow | null>(null);
  // The reset's temporary password, for the open account only. Cleared when the drawer closes.
  const [temporary, setTemporary] = useState<{ id: string; password: string } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const [dialogError, setDialogError] = useState<string>();
  const [forbidden, setForbidden] = useState(false);

  const tablePanelId = useId();
  const searchInputId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const panelRef = useRef<HTMLDivElement>(null);

  // The applied search changed (Back, a sidebar link, Clear filters): show it in the box.
  if ((query.search ?? "") !== syncedSearch) {
    setSyncedSearch(query.search ?? "");
    setSearch(query.search ?? "");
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
    listAccounts(query)
      .then((data) => {
        if (!live) return;
        const lastPage = lastAccountsPage(data.total, query.limit);
        if (query.page > lastPage) {
          router.replace(buildAccountsHref({ ...query, page: lastPage }), { scroll: false });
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
    return <NoAccess description="Only administrators can manage accounts." homeHref="/manage" />;
  }

  const goTo = (next: ListAccountsQuery) => {
    startTransition(() => {
      setShownQuery(next);
      router.push(buildAccountsHref(next), { scroll: false });
    });
  };
  const refresh = () => setVersion((v) => v + 1);
  const retry = () => {
    setResult(null);
    refresh();
  };

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    goTo({ ...shownQuery, search: search.trim() || undefined, page: 1 });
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

  function openAccount(row: AccountRow | null) {
    setOpened(row);
    if (!row || row.id !== temporary?.id) setTemporary(null);
  }

  // The drawer's row may have left this view (suspended on the Active tab): the native dialog would
  // hand focus back to a removed row button, so land on the table instead.
  function closeDrawer() {
    const gone = opened && !rows.some((r) => r.id === opened.id);
    openAccount(null);
    if (gone) requestAnimationFrame(() => panelRef.current?.focus());
  }

  function requestAction(account: AccountRow, action: AccountAction) {
    setPending({ account, action });
    setReason("");
    setReasonError(undefined);
    setDialogError(undefined);
  }

  async function confirmAction() {
    if (!pending) return;
    const { account, action } = pending;
    const copy = actionCopy(account, action);
    setReasonError(undefined);
    setDialogError(undefined);
    try {
      if (action === "reset") {
        const { temporaryPassword } = await resetPassword(account.id);
        setPending(null);
        setTemporary({ id: account.id, password: temporaryPassword });
        toast({ tone: "success", title: copy.doneTitle });
        return;
      }
      const { status } = await changeAccountStatus(account.id, action, reason);
      setPending(null);
      setOpened((current) => (current?.id === account.id ? { ...current, status } : current));
      toast({ tone: "success", title: copy.doneTitle });
      refresh();
    } catch (err) {
      if (err instanceof ReasonTooLongError) {
        setReasonError(err.message);
        return;
      }
      const apiError = toApiError(err);
      if (apiError.code === "SESSION_EXPIRED") return;
      if (apiError.status === 403) {
        // Both refusals use code FORBIDDEN. The page never offers actions on admin accounts, so on any
        // other row a 403 means the signed-in user is no longer an admin.
        setPending(null);
        openAccount(null);
        if (account.role === "ADMIN") toast({ tone: "warning", title: "Administrator accounts can't be changed here" });
        else setForbidden(true);
      } else if (apiError.status === 401) {
        router.replace(`/sign-in?next=${encodeURIComponent(view)}`);
      } else if (apiError.status === 400 && copy.takesReason && fieldErrors(apiError).reason) {
        setReasonError(fieldErrors(apiError).reason);
      } else if (apiError.status === 409 && action !== "reset") {
        // Someone else got there first: it is already in the wanted state. Keep the drawer, showing the truth.
        setPending(null);
        const status = action === "suspend" ? "SUSPENDED" : "ACTIVE";
        setOpened((current) => (current?.id === account.id ? { ...current, status } : current));
        toast({ tone: "info", title: copy.conflictTitle ?? apiError.message, description: "Someone else changed it first." });
        refresh();
      } else if (apiError.status === 404) {
        // Gone or deactivated: closing also forgets a temporary password shown for it.
        setPending(null);
        closeDrawer();
        toast({ tone: "warning", title: `${account.name} can't be changed any more`, description: "The list has been updated." });
        refresh();
      } else {
        setDialogError(apiError.message);
      }
    }
  }

  let countText = "";
  if (viewLoading) countText = "Loading accounts…";
  else if (total !== undefined) countText = `${total.toLocaleString()} ${total === 1 ? "account" : "accounts"}`;

  const copy = pending ? actionCopy(pending.account, pending.action) : null;
  const activeTab = STATUS_VIEWS.findIndex((v) => v.status === shownQuery.status);

  return (
    <DataTableLayout
      header={
        <PageHeader
          density="compact"
          title="Accounts"
          meta={
            <span className={styles.metaRow}>
              <span role="status">{countText}</span>
              {refreshing ? <Spinner size={16} label="Updating accounts" /> : null}
            </span>
          }
          actions={
            <ButtonLink href="/manage/accounts/new" variant="primary" iconStart="plus">
              New moderator
            </ButtonLink>
          }
        />
      }
      views={
        // Not the shared Tabs: it renders each tab's panel itself, while DataTableLayout keeps the
        // table outside the views slot. The tabs control that one table region (tablePanelId).
        <div role="tablist" aria-label="Account status" className={styles.tabs} onKeyDown={onTabKeyDown}>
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
        <div className={styles.toolbarRow}>
          <form className={styles.searchForm} onSubmit={onSearch} role="search" noValidate>
            {/* Not TextField: it always shows its label above the box; this toolbar needs it inline. */}
            <label htmlFor={searchInputId} className="dg-sr-only">
              Search by name or email
            </label>
            <input
              id={searchInputId}
              type="search"
              placeholder="Search by name or email"
              maxLength={MAX_SEARCH_LENGTH}
              className={styles.searchInput}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Button type="submit" variant="secondary" iconStart="search">
              Search
            </Button>
            {shownQuery.search ? (
              <Button variant="ghost" onClick={() => goTo({ ...shownQuery, search: undefined, page: 1 })}>
                Clear
              </Button>
            ) : null}
          </form>
          <Select
            label="Role"
            optional
            className={styles.roleFilter}
            options={ROLE_OPTIONS}
            value={shownQuery.role ?? ""}
            onChange={(e) => goTo({ ...shownQuery, role: (e.target.value || undefined) as AccountRole | undefined, page: 1 })}
          />
        </div>
      }
      pagination={
        !viewLoading && total !== undefined && total > shownQuery.limit ? (
          <Pagination page={shownQuery.page} pageSize={shownQuery.limit} total={total} onPageChange={(page) => goTo({ ...shownQuery, page })} />
        ) : null
      }
      drawer={
        <>
          <AccountDrawer
            account={opened}
            temporaryPassword={opened && temporary?.id === opened.id ? temporary.password : null}
            onClose={closeDrawer}
            onRequestAction={requestAction}
          />
          <ConfirmDialog
            open={Boolean(pending)}
            tone={copy?.destructive ? "destructive" : "neutral"}
            kicker={pending ? ROLE_LABELS[pending.account.role] : undefined}
            title={copy?.title ?? ""}
            confirmLabel={copy?.confirmLabel ?? "Confirm"}
            busyLabel={copy?.busyLabel}
            error={dialogError}
            onCancel={() => setPending(null)}
            onConfirm={confirmAction}
          >
            {/* Children, not body: body renders in a <p>, which can't hold a list or a field. */}
            {copy ? (
              <>
                <ul className={styles.effects}>
                  {copy.effects.map((effect) => (
                    <li key={effect}>{effect}</li>
                  ))}
                </ul>
                {copy.takesReason ? (
                  <TextArea
                    label="Reason"
                    optional
                    rows={3}
                    maxLength={MAX_REASON_LENGTH}
                    hint={`${reason.length}/${MAX_REASON_LENGTH}`}
                    help="Kept in the audit log only. The person never sees it."
                    value={reason}
                    error={reasonError}
                    onChange={(e) => {
                      setReason(e.target.value);
                      setReasonError(undefined);
                    }}
                  />
                ) : null}
              </>
            ) : null}
          </ConfirmDialog>
        </>
      }
    >
      <div ref={panelRef} tabIndex={-1} id={tablePanelId} role="tabpanel" aria-labelledby={`${tablePanelId}-tab-${activeTab}`}>
        {error ? (
          <Alert
            tone="danger"
            title="Couldn't load accounts"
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
            caption="All accounts"
            columns={COLUMNS}
            rows={rows}
            getRowId={(row) => row.id}
            loading={viewLoading}
            onRowOpen={(row) => openAccount(row)}
            empty={
              hasAccountFilters(shownQuery) ? (
                <EmptyState
                  compact
                  icon="users"
                  title="No accounts match"
                  description="Try another name or email, or clear the filters."
                  actions={
                    <Button variant="secondary" onClick={() => goTo({ page: 1, limit: shownQuery.limit })}>
                      Clear filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState compact icon="users" title="No accounts yet" description="Travelers appear here when they register." />
              )
            }
          />
        )}
      </div>
    </DataTableLayout>
  );
}

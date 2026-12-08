import type {
  AccountAction,
  AccountRole,
  AccountRow,
  AccountStatus,
  ListAccountsQuery,
} from "./account.types.ts";

export const ACCOUNTS_PATH = "/manage/accounts";
export const ACCOUNTS_PAGE_SIZE = 10;
/** MAX_ACCOUNT_SEARCH_LENGTH in the backend. */
export const MAX_SEARCH_LENGTH = 100;
/** AccountStatusChangeDto.reason @MaxLength(500). */
export const MAX_REASON_LENGTH = 500;

export const ROLES: AccountRole[] = ["TRAVELER", "HOTEL_MODERATOR", "AIRLINE_MODERATOR", "ADMIN"];
export const STATUSES: AccountStatus[] = ["ACTIVE", "SUSPENDED", "DEACTIVATED"];

export const ROLE_LABELS: Record<AccountRole, string> = {
  TRAVELER: "Traveler",
  HOTEL_MODERATOR: "Hotel moderator",
  AIRLINE_MODERATOR: "Airline moderator",
  ADMIN: "Administrator",
};

export type RawAccountsSearchParams = {
  q?: string | string[];
  role?: string | string[];
  status?: string | string[];
  page?: string | string[] | number;
};

function first(value: string | string[] | number | undefined): string | undefined {
  if (typeof value === "number") return String(value);
  return Array.isArray(value) ? value[0] : value;
}

/** URL search params → a valid GET /api/admin/accounts query. Unknown values are dropped. */
export function normalizeAccountsQuery(raw: RawAccountsSearchParams = {}): ListAccountsQuery {
  const search = first(raw.q)?.trim().slice(0, MAX_SEARCH_LENGTH) || undefined;
  const rawRole = first(raw.role)?.trim().toUpperCase();
  const role = ROLES.includes(rawRole as AccountRole) ? (rawRole as AccountRole) : undefined;
  const rawStatus = first(raw.status)?.trim().toUpperCase();
  const status = STATUSES.includes(rawStatus as AccountStatus) ? (rawStatus as AccountStatus) : undefined;
  const page = Number(first(raw.page)?.trim());
  return { page: Number.isInteger(page) && page >= 1 ? page : 1, limit: ACCOUNTS_PAGE_SIZE, search, role, status };
}

/** The page's URL for a query. Defaults are left out; parsing it gives the query back. */
export function buildAccountsHref(query: ListAccountsQuery): string {
  const params = new URLSearchParams();
  if (query.search) params.set("q", query.search);
  if (query.role) params.set("role", query.role.toLowerCase());
  if (query.status) params.set("status", query.status.toLowerCase());
  if (query.page > 1) params.set("page", String(query.page));
  const qs = params.toString();
  return qs ? `${ACCOUNTS_PATH}?${qs}` : ACCOUNTS_PATH;
}

export const hasAccountFilters = (q: ListAccountsQuery) => Boolean(q.search || q.role || q.status);

export function lastAccountsPage(total: number, limit: number): number {
  return Math.max(1, Math.ceil(total / limit));
}

/** What an admin may do to this account; the backend refuses admin targets and deactivated accounts. */
export function availableActions(row: Pick<AccountRow, "role" | "status">): AccountAction[] {
  if (row.role === "ADMIN" || row.status === "DEACTIVATED") return [];
  return row.status === "SUSPENDED" ? ["reactivate", "reset"] : ["suspend", "reset"];
}

/** Why the drawer shows no actions, when it shows none. */
export function noActionsReason(row: Pick<AccountRow, "role" | "status">): string | null {
  if (row.role === "ADMIN") return "Administrator accounts can't be suspended or reset here.";
  if (row.status === "DEACTIVATED") return "This account was deactivated by its owner, so it can't be changed.";
  return null;
}

export type ActionCopy = {
  title: string;
  effects: string[];
  confirmLabel: string;
  busyLabel: string;
  doneTitle: string;
  /** A 409 on suspend or reactivate: someone else already put it in that state. Reset has no 409. */
  conflictTitle?: string;
  destructive: boolean;
  /** Suspend and reactivate take an optional audit reason; reset takes no body. */
  takesReason: boolean;
};

/** What each confirmation says, from the backend's documented effects (ACC-16, ACC-07a). */
export function actionCopy(row: Pick<AccountRow, "name">, action: AccountAction): ActionCopy {
  switch (action) {
    case "suspend":
      return {
        title: `Suspend ${row.name}?`,
        effects: [
          "They're signed out everywhere and can't sign in.",
          "Their existing bookings stay valid.",
          "Their posts, comments and reviews stay visible.",
        ],
        confirmLabel: "Suspend account",
        busyLabel: "Suspending…",
        doneTitle: `${row.name} suspended`,
        conflictTitle: `${row.name} is already suspended`,
        destructive: true,
        takesReason: true,
      };
    case "reactivate":
      return {
        title: `Reactivate ${row.name}?`,
        effects: ["They can sign in again.", "Sessions from before the suspension stay signed out."],
        confirmLabel: "Reactivate account",
        busyLabel: "Reactivating…",
        doneTitle: `${row.name} reactivated`,
        conflictTitle: `${row.name} is already active`,
        destructive: false,
        takesReason: true,
      };
    case "reset":
      return {
        title: `Reset ${row.name}'s password?`,
        effects: [
          "Their current password stops working and they're signed out everywhere.",
          "You get a temporary password to share with them. It's shown once.",
          "They must set a new password the next time they sign in.",
        ],
        confirmLabel: "Reset password",
        busyLabel: "Resetting…",
        doneTitle: `${row.name}'s password was reset`,
        destructive: true,
        takesReason: false,
      };
  }
}

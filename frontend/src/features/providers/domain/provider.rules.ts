import type {
  ListProvidersQuery,
  ProviderKind,
  ProviderRow,
  ProviderStatusFilter,
  StatusAction,
} from "./provider.types.ts";

export const PROVIDERS_PATH = "/manage/providers";
export const PROVIDERS_PAGE_SIZE = 10;
/** ListProvidersQueryDto.q @MaxLength(100). */
export const MAX_QUERY_LENGTH = 100;
/** AccountStatusChangeDto.reason @MaxLength(500). */
export const MAX_REASON_LENGTH = 500;

type Tone = "success" | "warning" | "danger" | "info" | "neutral";

export const PROVIDER_KIND_LABELS: Record<ProviderKind, string> = { hotel: "Hotel", airline: "Airline" };

export function providerStatusDisplay(isActive: boolean): { label: string; tone: Tone } {
  return isActive ? { label: "Active", tone: "success" } : { label: "Inactive", tone: "neutral" };
}

export type RawProvidersSearchParams = {
  status?: string | string[];
  type?: string | string[];
  q?: string | string[];
  page?: string | string[] | number;
};

function first(value: string | string[] | number | undefined): string | undefined {
  if (typeof value === "number") return String(value);
  return Array.isArray(value) ? value[0] : value;
}

/** URL search params → a valid GET /api/admin/providers query. Unknown values are dropped. */
export function normalizeProvidersQuery(raw: RawProvidersSearchParams = {}): ListProvidersQuery {
  const rawStatus = first(raw.status)?.trim().toUpperCase();
  const status: ProviderStatusFilter | undefined =
    rawStatus === "ACTIVE" || rawStatus === "INACTIVE" ? rawStatus : undefined;
  const rawType = first(raw.type)?.trim().toLowerCase();
  const type: ProviderKind | undefined = rawType === "hotel" || rawType === "airline" ? rawType : undefined;
  const q = first(raw.q)?.trim().slice(0, MAX_QUERY_LENGTH) || undefined;
  const page = Number(first(raw.page)?.trim());
  return {
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    limit: PROVIDERS_PAGE_SIZE,
    status,
    type,
    q,
  };
}

/** The page's URL for a query. Defaults are left out; parsing it gives the query back. */
export function buildProvidersHref(query: ListProvidersQuery): string {
  const params = new URLSearchParams();
  if (query.status) params.set("status", query.status.toLowerCase());
  if (query.type) params.set("type", query.type);
  if (query.q) params.set("q", query.q);
  if (query.page > 1) params.set("page", String(query.page));
  const qs = params.toString();
  return qs ? `${PROVIDERS_PATH}?${qs}` : PROVIDERS_PATH;
}

export function lastProvidersPage(total: number, limit: number): number {
  return Math.max(1, Math.ceil(total / limit));
}

export const hasProviderFilters = (q: ListProvidersQuery) => Boolean(q.status || q.type || q.q);

export type StatusChangeCopy = {
  title: string;
  effects: string[];
  confirmLabel: string;
  busyLabel: string;
  doneTitle: string;
  /** A 409: the provider was already in the wanted state. */
  conflictTitle: string;
};

/** What the confirmation says, from the backend's documented effects (ACC-15). */
export function statusChangeCopy(row: Pick<ProviderRow, "name" | "type">, action: StatusAction): StatusChangeCopy {
  const kind = PROVIDER_KIND_LABELS[row.type].toLowerCase();
  const listings = row.type === "hotel" ? "Its rooms" : "Its flights";
  if (action === "deactivate") {
    return {
      title: `Deactivate ${row.name}?`,
      effects: [
        `${listings} are hidden from search and can't be booked.`,
        `Its public page and its moderators' changes stop working until it's reactivated.`,
        "Existing confirmed bookings stay valid.",
        `Its moderators and travelers with upcoming bookings are notified.`,
      ],
      confirmLabel: `Deactivate ${kind}`,
      busyLabel: "Deactivating…",
      doneTitle: `${row.name} deactivated`,
      conflictTitle: `${row.name} was already deactivated`,
    };
  }
  return {
    title: `Reactivate ${row.name}?`,
    effects: [
      `${listings} can be found and booked again.`,
      "Its public page and its moderators' changes work again.",
      "Its moderators are notified.",
    ],
    confirmLabel: `Reactivate ${kind}`,
    busyLabel: "Reactivating…",
    doneTitle: `${row.name} reactivated`,
    conflictTitle: `${row.name} was already active`,
  };
}

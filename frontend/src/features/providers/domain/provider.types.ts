/** ACC-15 · Admin list of hotels and airlines. `type` is also the :type path value of deactivate/reactivate. */
export type ProviderKind = "hotel" | "airline";

export type ProviderStatusFilter = "ACTIVE" | "INACTIVE";

export type ProviderRow = {
  id: string;
  type: ProviderKind;
  name: string;
  isActive: boolean;
  createdAt: string | null;
};

export type ProvidersPage = {
  items: ProviderRow[];
  page: number;
  limit: number;
  total: number;
};

export type ListProvidersQuery = {
  page: number;
  limit: number;
  status?: ProviderStatusFilter;
  type?: ProviderKind;
  q?: string;
};

export type StatusAction = "deactivate" | "reactivate";

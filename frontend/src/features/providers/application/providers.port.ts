import type { ListProvidersQuery, ProviderKind, ProvidersPage } from "../domain/provider.types.ts";

/** ACC-15 · Admin providers list and status changes. */
export interface ProvidersPort {
  listProviders(query: ListProvidersQuery): Promise<ProvidersPage>;
  setProviderActive(type: ProviderKind, id: string, active: boolean, reason?: string): Promise<{ isActive: boolean }>;
}

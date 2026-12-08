import { PROVIDERS_PAGE_SIZE } from "../domain/provider.rules.ts";
import type { ListProvidersQuery, ProvidersPage } from "../domain/provider.types.ts";
import type { ProvidersPort } from "./providers.port.ts";

/** One page of hotels and airlines, sorted by name, 10 per page (GEN-05). */
export function createListProvidersUseCase(port: Pick<ProvidersPort, "listProviders">) {
  return function listProviders(query: ListProvidersQuery): Promise<ProvidersPage> {
    return port.listProviders({ ...query, limit: PROVIDERS_PAGE_SIZE });
  };
}

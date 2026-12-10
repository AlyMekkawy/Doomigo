import { PROVIDER_SEARCH_LIMIT, providerTypeFor } from "../domain/moderator.rules.ts";
import type { ModeratorRole, ProviderOption } from "../domain/moderator.types.ts";
import type { ModeratorsPort } from "./moderator.port.ts";

/** Active hotels for a hotel moderator, active airlines for an airline moderator; the backend refuses others. */
export function createSearchProvidersUseCase(port: Pick<ModeratorsPort, "searchActiveProviders">) {
  return function searchProviders(role: ModeratorRole, q: string): Promise<ProviderOption[]> {
    return port.searchActiveProviders(providerTypeFor(role), q.trim(), PROVIDER_SEARCH_LIMIT);
  };
}

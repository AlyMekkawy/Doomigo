import type { ApiInit } from "../../../lib/api.ts";
import type { ProvidersPort } from "../application/providers.port.ts";
import { mapProvidersPageDto, type PaginatedProvidersDto } from "./providers.mapper.ts";

export type HttpRequest = <T = void>(path: string, init?: ApiInit) => Promise<T>;

/** HTTP adapter over GET /api/admin/providers and PATCH …/:type/:id/deactivate|reactivate (ACC-15). */
export function createProvidersHttpGateway(request: HttpRequest): ProvidersPort {
  return {
    async listProviders(query) {
      const dto = await request<PaginatedProvidersDto>("/admin/providers", {
        query: { status: query.status, type: query.type, q: query.q, page: query.page, limit: query.limit },
      });
      return mapProvidersPageDto(dto);
    },
    async setProviderActive(type, id, active, reason) {
      const res = await request<{ isActive: boolean }>(
        `/admin/providers/${type}/${encodeURIComponent(id)}/${active ? "reactivate" : "deactivate"}`,
        { method: "PATCH", body: reason ? { reason } : {} },
      );
      return { isActive: Boolean(res?.isActive) };
    },
  };
}

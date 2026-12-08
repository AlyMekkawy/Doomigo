import type { ApiInit } from "../../../lib/api.ts";
import type { ModeratorsPort } from "../application/moderator.port.ts";
import type { CreatedModerator, ProviderOption } from "../domain/moderator.types.ts";

export type HttpRequest = <T = void>(path: string, init?: ApiInit) => Promise<T>;

type CreatedModeratorDto = {
  id: string;
  name: string;
  email: string;
  role: CreatedModerator["role"];
  provider?: { type: string; id: string } | null;
  mustChangePassword?: boolean;
};

type ProvidersDto = { items?: Array<{ id: string; type: "hotel" | "airline"; name: string; isActive: boolean }> };

export function createModeratorsHttpGateway(request: HttpRequest): ModeratorsPort {
  return {
    async createModerator(body) {
      const dto = await request<CreatedModeratorDto>("/admin/moderators", { method: "POST", body });
      return {
        id: dto.id,
        name: dto.name,
        email: dto.email,
        role: dto.role,
        providerId: dto.provider?.id ?? body.providerId,
        mustChangePassword: dto.mustChangePassword ?? true,
      };
    },
    async searchActiveProviders(type, q, limit) {
      const dto = await request<ProvidersDto>("/admin/providers", { query: { type, status: "ACTIVE", q, limit } });
      return (dto.items ?? [])
        .filter((p) => p.isActive && p.type === type)
        .map((p): ProviderOption => ({ id: p.id, name: p.name, type: p.type }));
    },
  };
}

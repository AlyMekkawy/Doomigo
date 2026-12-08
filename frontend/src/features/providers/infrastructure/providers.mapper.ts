import type { ProviderRow, ProvidersPage } from "../domain/provider.types.ts";

/** ProviderListItem from backend admin-providers.controller.ts. Dates arrive as ISO strings. */
export type ProviderListItemDto = {
  id: string;
  type: "airline" | "hotel";
  name: string;
  isActive: boolean;
  createdAt?: string | null;
};

export type PaginatedProvidersDto = {
  items: ProviderListItemDto[];
  page: number;
  limit: number;
  total: number;
};

export function mapProviderDto(dto: ProviderListItemDto): ProviderRow {
  return { id: dto.id, type: dto.type, name: dto.name, isActive: Boolean(dto.isActive), createdAt: dto.createdAt ?? null };
}

export function mapProvidersPageDto(dto: PaginatedProvidersDto): ProvidersPage {
  return {
    items: Array.isArray(dto.items) ? dto.items.map(mapProviderDto) : [],
    page: dto.page,
    limit: dto.limit,
    total: dto.total,
  };
}

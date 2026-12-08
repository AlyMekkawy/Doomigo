import type { ApiInit } from "../../../lib/api.ts";
import type { AccountsPort } from "../application/accounts.port.ts";
import type { AccountRow, AccountsPage, AccountStatus } from "../domain/account.types.ts";

export type HttpRequest = <T = void>(path: string, init?: ApiInit) => Promise<T>;

export type AccountItemDto = {
  id: string;
  name: string;
  email: string;
  role: AccountRow["role"];
  status: AccountRow["status"];
  registeredAt?: string | null;
};

export type PaginatedAccountsDto = { items: AccountItemDto[]; page: number; limit: number; total: number };

export function mapAccountDto(dto: AccountItemDto): AccountRow {
  return { id: dto.id, name: dto.name, email: dto.email, role: dto.role, status: dto.status, registeredAt: dto.registeredAt ?? null };
}

export function mapAccountsPageDto(dto: PaginatedAccountsDto): AccountsPage {
  return { items: Array.isArray(dto.items) ? dto.items.map(mapAccountDto) : [], page: dto.page, limit: dto.limit, total: dto.total };
}

/** HTTP adapter over the admin account routes (ACC-14/16, ACC-07a). Failures stay the ApiError from lib/api. */
export function createAccountsHttpGateway(request: HttpRequest): AccountsPort {
  return {
    async listAccounts(query) {
      const dto = await request<PaginatedAccountsDto>("/admin/accounts", {
        query: { search: query.search, role: query.role, status: query.status, page: query.page, limit: query.limit },
      });
      return mapAccountsPageDto(dto);
    },
    async setAccountStatus(id, action, reason) {
      const res = await request<{ id: string; status: AccountStatus }>(
        `/admin/accounts/${encodeURIComponent(id)}/${action}`,
        { method: "PATCH", body: reason ? { reason } : {} },
      );
      return { status: res.status };
    },
    async resetPassword(id) {
      const res = await request<{ temporaryPassword: string }>(`/admin/users/${encodeURIComponent(id)}/reset-password`, {
        method: "POST",
      });
      return { temporaryPassword: res.temporaryPassword };
    },
  };
}

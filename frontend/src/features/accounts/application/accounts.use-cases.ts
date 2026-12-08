import { ACCOUNTS_PAGE_SIZE, MAX_REASON_LENGTH } from "../domain/account.rules.ts";
import type { AccountsPage, AccountStatus, ListAccountsQuery, StatusAction } from "../domain/account.types.ts";
import type { AccountsPort } from "./accounts.port.ts";

export class ReasonTooLongError extends Error {
  constructor() {
    super(`Keep the reason to ${MAX_REASON_LENGTH} characters or fewer.`);
  }
}

/** One page of accounts, newest first, 10 per page (GEN-05). */
export function createListAccountsUseCase(port: Pick<AccountsPort, "listAccounts">) {
  return function listAccounts(query: ListAccountsQuery): Promise<AccountsPage> {
    return port.listAccounts({ ...query, limit: ACCOUNTS_PAGE_SIZE });
  };
}

/** Suspends or reactivates an account (ACC-16). The reason goes to the audit log only. */
export function createChangeAccountStatusUseCase(port: Pick<AccountsPort, "setAccountStatus">) {
  return async function changeAccountStatus(
    id: string,
    action: StatusAction,
    reason?: string,
  ): Promise<{ status: AccountStatus }> {
    const trimmed = reason?.trim() || undefined;
    if (trimmed && trimmed.length > MAX_REASON_LENGTH) throw new ReasonTooLongError();
    return port.setAccountStatus(id, action, trimmed);
  };
}

/** Resets a password to a temporary one (ACC-07a). */
export function createResetPasswordUseCase(port: Pick<AccountsPort, "resetPassword">) {
  return function resetPassword(id: string): Promise<{ temporaryPassword: string }> {
    return port.resetPassword(id);
  };
}

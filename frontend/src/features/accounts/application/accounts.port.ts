import type { AccountsPage, AccountStatus, ListAccountsQuery, StatusAction } from "../domain/account.types.ts";

/** ACC-14/15/16 and ACC-07a · Admin account management. */
export interface AccountsPort {
  listAccounts(query: ListAccountsQuery): Promise<AccountsPage>;
  setAccountStatus(id: string, action: StatusAction, reason?: string): Promise<{ status: AccountStatus }>;
  /** Returns the temporary password; the API shows it this one time. */
  resetPassword(id: string): Promise<{ temporaryPassword: string }>;
}

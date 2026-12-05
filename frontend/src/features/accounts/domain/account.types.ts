/** ACC-14 · Admin list of every account. Mirrors backend Role and AccountStatus. */
export type AccountRole = "TRAVELER" | "ADMIN" | "AIRLINE_MODERATOR" | "HOTEL_MODERATOR";
export type AccountStatus = "ACTIVE" | "SUSPENDED" | "DEACTIVATED";

export type AccountRow = {
  id: string;
  name: string;
  email: string;
  role: AccountRole;
  status: AccountStatus;
  registeredAt: string | null;
};

export type AccountsPage = { items: AccountRow[]; page: number; limit: number; total: number };

export type ListAccountsQuery = {
  page: number;
  limit: number;
  search?: string;
  role?: AccountRole;
  status?: AccountStatus;
};

export type AccountAction = "suspend" | "reactivate" | "reset";
export type StatusAction = Exclude<AccountAction, "reset">;

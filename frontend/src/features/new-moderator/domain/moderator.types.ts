/** ACC-13 · An admin creates a moderator linked to one hotel or airline. */
export type ModeratorRole = "HOTEL_MODERATOR" | "AIRLINE_MODERATOR";
export type ProviderKind = "hotel" | "airline";

/** An active provider from GET /api/admin/providers (G-4). */
export type ProviderOption = { id: string; name: string; type: ProviderKind };

export type ModeratorDraft = {
  role: ModeratorRole;
  provider: ProviderOption | null;
  name: string;
  email: string;
  temporaryPassword: string;
};

export type ModeratorField = "role" | "provider" | "name" | "email" | "temporaryPassword";
export type ModeratorErrors = Partial<Record<ModeratorField, string>>;

export type CreatedModerator = {
  id: string;
  name: string;
  email: string;
  role: ModeratorRole;
  providerId: string;
  mustChangePassword: boolean;
};

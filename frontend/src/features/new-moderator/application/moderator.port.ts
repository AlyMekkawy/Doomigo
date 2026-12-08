import type { CreatedModerator, ProviderKind, ProviderOption } from "../domain/moderator.types.ts";

export type CreateModeratorBody = {
  name: string;
  email: string;
  role: CreatedModerator["role"];
  providerId: string;
  temporaryPassword: string;
};

/** POST /api/admin/moderators (ACC-13) and the active-provider search for its picker (G-4). */
export interface ModeratorsPort {
  createModerator(body: CreateModeratorBody): Promise<CreatedModerator>;
  searchActiveProviders(type: ProviderKind, q: string, limit: number): Promise<ProviderOption[]>;
}

import { buildModeratorBody, validateModerator } from "../domain/moderator.rules.ts";
import type { CreatedModerator, ModeratorDraft, ModeratorErrors } from "../domain/moderator.types.ts";
import type { ModeratorsPort } from "./moderator.port.ts";

/** Thrown before any request when the draft breaks a rule the backend would also refuse. */
export class ModeratorDraftInvalidError extends Error {
  readonly fields: ModeratorErrors;
  constructor(fields: ModeratorErrors) {
    super("Some fields need attention.");
    this.fields = fields;
  }
}

export function createCreateModeratorUseCase(port: Pick<ModeratorsPort, "createModerator">) {
  return async function createModerator(draft: ModeratorDraft): Promise<CreatedModerator> {
    const errors = validateModerator(draft);
    if (Object.keys(errors).length) throw new ModeratorDraftInvalidError(errors);
    return port.createModerator(buildModeratorBody(draft));
  };
}

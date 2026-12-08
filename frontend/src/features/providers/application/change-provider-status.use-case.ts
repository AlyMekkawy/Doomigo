import { MAX_REASON_LENGTH } from "../domain/provider.rules.ts";
import type { ProviderRow, StatusAction } from "../domain/provider.types.ts";
import type { ProvidersPort } from "./providers.port.ts";

export class ReasonTooLongError extends Error {
  constructor() {
    super(`Keep the reason to ${MAX_REASON_LENGTH} characters or fewer.`);
  }
}

/** Deactivates or reactivates a provider (ACC-15). The reason is for the audit log only. */
export function createChangeProviderStatusUseCase(port: Pick<ProvidersPort, "setProviderActive">) {
  return async function changeProviderStatus(
    row: Pick<ProviderRow, "id" | "type">,
    action: StatusAction,
    reason?: string,
  ): Promise<{ isActive: boolean }> {
    const trimmed = reason?.trim() || undefined;
    if (trimmed && trimmed.length > MAX_REASON_LENGTH) throw new ReasonTooLongError();
    return port.setProviderActive(row.type, row.id, action === "reactivate", trimmed);
  };
}

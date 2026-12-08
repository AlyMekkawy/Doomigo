import { MAX_NOTE_LENGTH } from "../domain/content-report.rules.ts";
import type { ContentReport, ResolutionAction } from "../domain/content-report.types.ts";
import type { ContentReportsPort } from "./content-report.port.ts";

export class NoteTooLongError extends Error {
  readonly field = "note";
  constructor() {
    super(`Keep the note to ${MAX_NOTE_LENGTH} characters or fewer.`);
  }
}

/** Dismisses a report, or hides or deletes the reported content (GEN-10). The note is internal. */
export function createResolveContentReportUseCase(port: Pick<ContentReportsPort, "resolveReport">) {
  return async function resolveContentReport(
    id: string,
    action: ResolutionAction,
    note?: string,
  ): Promise<ContentReport> {
    const trimmed = note?.trim() || undefined;
    if (trimmed && trimmed.length > MAX_NOTE_LENGTH) throw new NoteTooLongError();
    return port.resolveReport(id, action, trimmed);
  };
}

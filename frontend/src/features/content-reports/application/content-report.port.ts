import type {
  ContentReport,
  ContentReportsPage,
  ListContentReportsQuery,
  ResolutionAction,
} from "../domain/content-report.types.ts";

/** Admin review of content reports (GEN-10). */
export interface ContentReportsPort {
  listReports(query: ListContentReportsQuery): Promise<ContentReportsPage>;
  /** Resolves an OPEN report. HIDDEN and DELETED also hide or delete the content itself. */
  resolveReport(id: string, action: ResolutionAction, note?: string): Promise<ContentReport>;
}

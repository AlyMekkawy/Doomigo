import { REPORTS_PAGE_SIZE } from "../domain/content-report.rules.ts";
import type { ContentReportsPage, ListContentReportsQuery } from "../domain/content-report.types.ts";
import type { ContentReportsPort } from "./content-report.port.ts";

/** Loads one page of content reports, Open by default, newest first (GEN-10). Always 10 per page (GEN-05). */
export function createListContentReportsUseCase(port: Pick<ContentReportsPort, "listReports">) {
  return function listContentReports(query: ListContentReportsQuery): Promise<ContentReportsPage> {
    return port.listReports({ ...query, limit: REPORTS_PAGE_SIZE });
  };
}

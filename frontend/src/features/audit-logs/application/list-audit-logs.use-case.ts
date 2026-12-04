import {
  normalizeAuditLogsQuery,
  type RawAuditLogsSearchParams,
} from "../domain/audit-log.rules.ts";
import type { AuditLogsPage, ListAuditLogsQuery } from "../domain/audit-log.types.ts";
import type { AuditLogsReadPort } from "./audit-log.port.ts";

export type ListAuditLogsResult = AuditLogsPage & {
  query: ListAuditLogsQuery;
};

/** Loads one paginated, filtered slice of admin audit logs (GEN-07, GEN-05). */
export function createListAuditLogsUseCase(port: AuditLogsReadPort) {
  return async function listAuditLogs(
    rawParams: RawAuditLogsSearchParams = {},
  ): Promise<ListAuditLogsResult> {
    const query = normalizeAuditLogsQuery(rawParams);
    const page = await port.listAuditLogs(query);
    return { ...page, query };
  };
}

import type { AuditLogsPage, ListAuditLogsQuery } from "../domain/audit-log.types.ts";

/** Capability-focused read port for querying the admin audit log (GEN-07). */
export interface AuditLogsReadPort {
  listAuditLogs(query: ListAuditLogsQuery): Promise<AuditLogsPage>;
}

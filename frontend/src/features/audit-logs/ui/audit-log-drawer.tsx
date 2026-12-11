"use client";

import { Badge, Button, Dialog } from "@/src/components/ui";
import { formatDate, formatTime } from "@/src/lib/format";
import {
  formatAuditActionLabel,
  formatAuditActorPrimary,
  formatAuditRoleLabel,
  formatTargetTypeLabel,
} from "../domain/audit-log.rules";
import type { AuditLogEntry } from "../domain/audit-log.types";
import styles from "./audit-logs-view.module.css";

export type AuditLogDrawerProps = {
  entry: AuditLogEntry | null;
  onClose: () => void;
};

/** Right-hand detail drawer inspecting full actor, target, IP, and metadata for one audit entry. */
export function AuditLogDrawer({ entry, onClose }: AuditLogDrawerProps) {
  return (
    <Dialog
      open={Boolean(entry)}
      onClose={onClose}
      placement="right"
      size="md"
      title={entry ? formatAuditActionLabel(entry.action) : "Audit entry"}
      description={
        entry
          ? `${formatDate(entry.createdAt, "UTC")} · ${formatTime(entry.createdAt, "UTC")} UTC`
          : undefined
      }
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      {entry ? (
        <dl className={styles.drawerGrid}>
          <div className={styles.drawerItem}>
            <dt>Action code</dt>
            <dd className="dg-mono">{entry.action}</dd>
          </div>
          <div className={styles.drawerItem}>
            <dt>Actor</dt>
            <dd>
              {formatAuditActorPrimary(entry.actor)}{" "}
              <Badge tone={entry.actor.role === "SYSTEM" ? "neutral" : "info"}>
                {formatAuditRoleLabel(entry.actor.role)}
              </Badge>
            </dd>
          </div>
          {entry.actor.email ? (
            <div className={styles.drawerItem}>
              <dt>Actor email</dt>
              <dd>{entry.actor.email}</dd>
            </div>
          ) : null}
          {entry.actor.id ? (
            <div className={styles.drawerItem}>
              <dt>Actor ID</dt>
              <dd className="dg-mono">{entry.actor.id}</dd>
            </div>
          ) : null}
          <div className={styles.drawerItem}>
            <dt>Target</dt>
            <dd>
              {formatTargetTypeLabel(entry.targetType)}
              {entry.targetName ? ` · ${entry.targetName}` : ""}
              {entry.targetId ? (
                <>
                  {" · "}
                  <span className="dg-mono">{entry.targetId}</span>
                </>
              ) : null}
            </dd>
          </div>
          <div className={styles.drawerItem}>
            <dt>IP address</dt>
            <dd className="dg-mono">{entry.ip ?? "Not recorded"}</dd>
          </div>
          {entry.metadata && Object.keys(entry.metadata).length > 0 ? (
            <div className={styles.drawerItem}>
              <dt>Metadata</dt>
              <dd>
                <pre className={styles.metadataBlock}>
                  {JSON.stringify(entry.metadata, null, 2)}
                </pre>
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </Dialog>
  );
}

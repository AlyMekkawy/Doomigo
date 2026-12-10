import { Badge, Button, StatusBadge } from "@/src/components/ui";
import { formatDate, formatTime } from "@/src/lib/format";
import {
  contextHref,
  REASON_LABELS,
  RESOLUTION_DISPLAY,
  shortId,
  TARGET_TYPE_LABELS,
} from "../domain/content-report.rules";
import type { ContentReport } from "../domain/content-report.types";
import styles from "./content-reports-view.module.css";

function when(instant: string): string {
  return `${formatDate(instant, "UTC")} · ${formatTime(instant, "UTC")} UTC`;
}

function Id({ value }: { value: string }) {
  return (
    <span className="dg-mono" title={value}>
      {shortId(value)}
    </span>
  );
}

/** The person's name first; the id stays beside it for cross-checking in Accounts. */
function Person({ name, id }: { name: string | null; id: string }) {
  return (
    <>
      {name ?? "Deleted account"} <span className={styles.personId}><Id value={id} /></span>
    </>
  );
}

/** A9 detail pane: what was reported, why, and (once resolved) what the admin decided. */
export function ReportDetail({ report, onBack }: { report: ContentReport; onBack: () => void }) {
  const typeLabel = TARGET_TYPE_LABELS[report.targetType];
  const href = contextHref(report);
  const resolution = report.resolutionAction ? RESOLUTION_DISPLAY[report.resolutionAction] : null;

  return (
    <article className={styles.detail} aria-labelledby={`report-${report.id}-title`}>
      <Button variant="ghost" size="sm" iconStart="chevronLeft" onClick={onBack} className={styles.back}>
        Back to reports
      </Button>

      <header className={styles.detailHeader}>
        <p className="dg-overline">{typeLabel}</p>
        <h2 id={`report-${report.id}-title`} className={styles.detailTitle} tabIndex={-1}>
          Reported for {REASON_LABELS[report.reason].toLowerCase()}
        </h2>
        <div className={styles.badges}>
          <StatusBadge kind="report" status={report.status} />
          {resolution ? <Badge tone={resolution.tone}>{resolution.label}</Badge> : null}
        </div>
      </header>

      <section aria-labelledby={`report-${report.id}-content`} className={styles.block}>
        <h3 id={`report-${report.id}-content`} className={styles.blockTitle}>
          Reported {typeLabel.toLowerCase()}
        </h3>
        <blockquote className={styles.excerpt}>
          {report.targetExcerpt || <span className={styles.noText}>No text was captured.</span>}
        </blockquote>
        <p className={styles.caption}>As it read when it was reported. Up to the first 500 characters.</p>
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className={styles.contextLink}>
            View in context<span className="dg-sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
      </section>

      <section aria-labelledby={`report-${report.id}-why`} className={styles.block}>
        <h3 id={`report-${report.id}-why`} className={styles.blockTitle}>
          Reporter&apos;s details
        </h3>
        {report.details ? (
          <p className={styles.prose}>{report.details}</p>
        ) : (
          <p className={styles.noText}>No details given.</p>
        )}
      </section>

      <dl className={styles.facts}>
        <dt>Reported</dt>
        <dd className="dg-tnum">{when(report.createdAt)}</dd>
        <dt>Reporter</dt>
        <dd><Person name={report.reporterName} id={report.reporterUserId} /></dd>
        <dt>Content owner</dt>
        <dd><Person name={report.targetOwnerName} id={report.targetOwnerId} /></dd>
        <dt>{typeLabel} id</dt>
        <dd><Id value={report.targetId} /></dd>
        {report.reviewedAt ? (
          <>
            <dt>Resolved</dt>
            <dd className="dg-tnum">{when(report.reviewedAt)}</dd>
            <dt>Resolved by</dt>
            <dd>{report.reviewedBy ? <Person name={report.reviewerName} id={report.reviewedBy} /> : "System (the content was removed by its author)"}</dd>
          </>
        ) : null}
        {report.status === "RESOLVED" ? (
          <>
            <dt>Internal note</dt>
            <dd>{report.resolutionNote ?? <span className={styles.muted}>None</span>}</dd>
          </>
        ) : null}
      </dl>
    </article>
  );
}

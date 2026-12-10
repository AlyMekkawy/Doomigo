"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Icon } from "@/src/components/ui/Icon";
import { IconButton } from "@/src/components/ui/Button";
import { ConfirmDialog } from "@/src/components/ui/ConfirmDialog";
import { ProgressStepper } from "@/src/components/ui/ProgressStepper";
import { Wordmark } from "@/src/components/brand/Wordmark";
import { SkipLink } from "./SkipLink";
import shell from "./Shell.module.css";
import styles from "./TransactionShell.module.css";

export type TransactionShellProps = {
  children: ReactNode;
  steps: string[];
  /** Zero-based current step. */
  current: number;
  /** Persistent summary rail (desktop). Typically <TransactionSummary>. */
  summary?: ReactNode;
  /** Phone: collapsed summary line, e.g. "Cairo ⇄ Paris · 2 adults". Tapping reveals `summary`. */
  summaryLine?: string;
  /** Phone sticky bar: total + the step's action. */
  mobileTotal?: string;
  mobileAction?: ReactNode;
  /** Hold timer / important status shown above content on phones and inside summary on desktop. */
  status?: ReactNode;
  /** Where Back goes on phones (previous step). */
  backHref?: string;
  /** When true (e.g. seats are held), leaving via the wordmark asks first. */
  guardExit?: boolean;
  exitMessage?: string;
  /** Wide steps (seat map) hide the rail on desktop. */
  wide?: boolean;
  helpHref?: string;
};

/**
 * S3 · Transaction shell — booking, payment and booking changes. No global nav, footer or Wingo.
 * Minimal bar (wordmark · stepper · secure cue · help) · step column · persistent summary rail.
 */
export function TransactionShell({
  children, steps, current, summary, summaryLine, mobileTotal, mobileAction, status, backHref,
  guardExit = false, exitMessage = "Your progress and any held seats will be released.", wide = false, helpHref = "/help/booking",
}: TransactionShellProps) {
  const router = useRouter();
  const [confirmExit, setConfirmExit] = useState(false);
  const [showSummary, setShowSummary] = useState(false);

  return (
    <div className={styles.shell}>
      <SkipLink />
      <header className={styles.header}>
        <Link href="/" className={styles.home} aria-label="Leave checkout — Doomigo home"
          onClick={(e) => { if (guardExit) { e.preventDefault(); setConfirmExit(true); } }}>
          <Wordmark height={24} href={null} />
        </Link>
        {backHref ? <span className={styles.back}><IconButton icon="chevronLeft" label="Back to previous step" onClick={() => router.push(backHref)} /></span> : null}
        <div className={styles.progress}>
          <ProgressStepper steps={steps} current={current} label="Booking progress" />
          <span className={styles.stepLabel} aria-hidden="true">Step {current + 1} of {steps.length}<strong>{steps[current]}</strong></span>
        </div>
        <span className={styles.secure}><Icon name="lock" size={16} />Secure checkout</span>
        <Link href={helpHref} className={styles.help} aria-label="Booking help" target="_blank"><Icon name="help" /></Link>
      </header>

      {summary && summaryLine ? (
        <div className={styles.mobileSummary}>
          <button type="button" aria-expanded={showSummary} onClick={() => setShowSummary((s) => !s)}>
            <span>{summaryLine}</span><span className={styles.details}>Details <Icon name="chevronDown" size={16} /></span>
          </button>
          {showSummary ? <div className={styles.mobileSummaryBody}>{summary}</div> : null}
        </div>
      ) : null}
      {status ? <div className={styles.mobileStatus}>{status}</div> : null}

      <div className={`${styles.body} ${wide || !summary ? styles.single : ""}`}>
        <main id="main" tabIndex={-1} className={shell.main}>{children}</main>
        {summary && !wide ? <div className={styles.rail}><div className={styles.sticky}>{status}{summary}</div></div> : null}
      </div>

      {mobileAction ? (
        <div className={styles.mobileBar}>
          {mobileTotal ? <span className={styles.total}><span>Total</span><strong>{mobileTotal}</strong></span> : <span />}
          {mobileAction}
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmExit}
        onCancel={() => setConfirmExit(false)}
        onConfirm={() => { setConfirmExit(false); router.push("/"); }}
        title="Leave checkout?"
        body={exitMessage}
        confirmLabel="Leave checkout"
        cancelLabel="Stay"
      />
    </div>
  );
}

export type TransactionSummaryProps = {
  overline?: string;
  title: ReactNode;
  meta?: ReactNode;
  lines: Array<{ label: ReactNode; value: ReactNode }>;
  total: ReactNode;
  /** What the total is, e.g. "You pay" on a change. */
  totalLabel?: ReactNode;
  /** The step's action, repeated from the step column. */
  action?: ReactNode;
};

/** Contents of the summary rail: trip, line items, total, action. */
export function TransactionSummary({ overline = "Your trip", title, meta, lines, total, totalLabel = "Total", action }: TransactionSummaryProps) {
  return (
    <aside aria-label="Booking summary" className={styles.summary}>
      <span className="dg-overline">{overline}</span>
      <strong className={styles.sumTitle}>{title}</strong>
      {meta ? <span className={styles.sumMeta}>{meta}</span> : null}
      <dl className={styles.lines}>
        {lines.map((l, i) => <div key={i}><dt>{l.label}</dt><dd className="dg-tnum">{l.value}</dd></div>)}
        <div className={styles.totalRow}><dt>{totalLabel}</dt><dd className="dg-tnum">{total}</dd></div>
      </dl>
      {action}
    </aside>
  );
}

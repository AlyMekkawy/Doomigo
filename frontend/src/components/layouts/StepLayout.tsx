import Link from "next/link";
import type { FormHTMLAttributes, ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Alert } from "@/src/components/ui/Alert";
import { buttonClassName } from "@/src/components/ui/Button";
import { Icon } from "@/src/components/ui/Icon";
import styles from "./StepLayout.module.css";

export type StepLayoutProps = Omit<FormHTMLAttributes<HTMLFormElement>, "title" | "action"> & {
  /** Step title, phrased as the task: "Who's travelling?" */
  title: ReactNode;
  guidance?: ReactNode;
  /** Errors from Continue: a summary that links to each field. Focus moves here. */
  errors?: Array<{ fieldId: string; message: string }>;
  children: ReactNode;
  /** Previous step URL (data is kept). Omit on the first step. */
  backHref?: string;
  /** The step's action button (type="submit"): primary for FORM/CHOOSE, strong for PAY. */
  primaryAction: ReactNode;
};

/**
 * A6 · Multistep form step — sits inside <TransactionShell> (or AuthShell/ManagementShell for long creation).
 * Step types: FORM · CHOOSE · REVIEW · PAY · DONE. One step = one URL; Continue validates this step only.
 */
export function StepLayout({ title, guidance, errors, children, backHref, primaryAction, className, noValidate = true, ...form }: StepLayoutProps) {
  return (
    <form className={cx(styles.step, className)} noValidate={noValidate} {...form}>
      <div className={styles.head}>
        <h1 className={styles.title}>{title}</h1>
        {guidance ? <p className={styles.guidance}>{guidance}</p> : null}
      </div>
      {errors?.length ? (
        <div tabIndex={-1} id="step-errors">
          <Alert tone="danger" title={errors.length === 1 ? "One thing needs fixing" : `${errors.length} things need fixing`}>
            <ul className={styles.errorList}>{errors.map((e) => <li key={e.fieldId}><a href={`#${e.fieldId}`}>{e.message}</a></li>)}</ul>
          </Alert>
        </div>
      ) : null}
      <div className={styles.content}>{children}</div>
      <div className={styles.nav}>
        {backHref ? <Link href={backHref} className={buttonClassName({ variant: "ghost" })}><Icon name="chevronLeft" />Back</Link> : <span />}
        {primaryAction}
      </div>
    </form>
  );
}

export type ReviewSectionProps = { title: string; editHref: string; rows: Array<{ label: ReactNode; value: ReactNode }> };

/** REVIEW step: read-only block with Edit → that step and back. */
export function ReviewSection({ title, editHref, rows }: ReviewSectionProps) {
  return (
    <section className={styles.review} aria-label={title}>
      <div className={styles.reviewHead}><h2>{title}</h2><Link href={editHref} aria-label={`Edit ${title.toLowerCase()}`}>Edit</Link></div>
      <dl>{rows.map((r, i) => <div key={i}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>
    </section>
  );
}

/** Grouped card for a set of fields inside a FORM step (e.g. one passenger). */
export function StepGroup({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <fieldset className={styles.group}>
      <legend className="dg-overline">{title}</legend>
      <div className={styles.groupBody}>{children}</div>
    </fieldset>
  );
}

import type { FormHTMLAttributes, ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Icon } from "@/src/components/ui/Icon";
import styles from "./ManagementFormLayout.module.css";

export type FormSectionStatus = "complete" | "error" | "pending";

export type ManagementFormLayoutProps = Omit<FormHTMLAttributes<HTMLFormElement>, "title"> & {
  /** <PageHeader density="compact"> — "New flight" / "Edit room". */
  header: ReactNode;
  /** Section index with live status. */
  sections: Array<{ id: string; label: string; status?: FormSectionStatus }>;
  /** <FormSection> cards in a single 640px column. */
  children: ReactNode;
  /** Edit mode only: destructive actions, rendered last. */
  dangerZone?: ReactNode;
  dirty?: boolean;
  /** e.g. "2 fields need attention". */
  problems?: string;
  /** Cancel (ghost) + Create/Save (primary, type="submit"). */
  actions: ReactNode;
};

/**
 * A8 · Management form — create/edit flights, hotels, rooms, policies, moderators.
 * Section index (≥1024) · single column of sections · sticky save bar showing dirty/error state.
 */
export function ManagementFormLayout({ header, sections, children, dangerZone, dirty, problems, actions, className, noValidate = true, ...form }: ManagementFormLayoutProps) {
  return (
    <form className={cx(styles.layout, className)} noValidate={noValidate} {...form}>
      <div className={styles.header}>{header}</div>
      <nav aria-label="Form sections" className={styles.index}>
        <ul>
          {sections.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`}>
                {s.status === "complete" ? <Icon name="check" size={16} className={styles.ok} label="Complete" /> : s.status === "error" ? <Icon name="error" size={16} className={styles.bad} label="Needs attention" /> : <span className={styles.dot} aria-hidden="true" />}
                {s.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className={styles.column}>
        {children}
        {dangerZone ? <section aria-label="Danger zone" className={styles.danger}>{dangerZone}</section> : null}
      </div>
      <div className={styles.bar}>
        <span role="status" className={styles.state}>
          {problems ? <><Icon name="warning" size={16} />{problems}</> : dirty ? <><Icon name="clock" size={16} />Unsaved changes</> : null}
        </span>
        <div className={styles.actions}>{actions}</div>
      </div>
    </form>
  );
}

export function FormSection({ id, title, description, children }: { id: string; title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={styles.section}>
      <div><h2 id={`${id}-title`} className={styles.sectionTitle}>{title}</h2>{description ? <p className={styles.sectionDesc}>{description}</p> : null}</div>
      <div className={styles.sectionBody}>{children}</div>
    </section>
  );
}

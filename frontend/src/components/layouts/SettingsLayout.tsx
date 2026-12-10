import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import styles from "./SettingsLayout.module.css";

export type SettingsNavItem = { id: string; label: string; href: string; danger?: boolean; /** The section has edits not saved yet. */ unsaved?: boolean };

export type SettingsLayoutProps = {
  header: ReactNode;
  sections: SettingsNavItem[];
  activeId: string;
  children: ReactNode;
};

/**
 * A2 · Settings — traveler account (S1) and airline/hotel profile (S4).
 * Section nav (≥1024) + stacked SettingsSection cards. <1024 the nav is hidden: use the section list page.
 */
export function SettingsLayout({ header, sections, activeId, children }: SettingsLayoutProps) {
  return (
    <div className={styles.layout}>
      <div className={styles.header}>{header}</div>
      <nav aria-label="Settings sections" className={styles.nav}>
        <ul>
          {sections.map((s) => (
            <li key={s.id}>
              <Link href={s.href} aria-current={s.id === activeId ? "page" : undefined} className={cx(styles.link, s.id === activeId && styles.active, s.danger && styles.danger)}>
                {s.label}
                {s.unsaved ? <span className={styles.navUnsaved}>Unsaved</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className={styles.content}>{children}</div>
    </div>
  );
}

export type SettingsSectionProps = {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  /** Discard + Save for THIS section only. */
  footer?: ReactNode;
  /** Shows "Unsaved changes". Pair with a beforeunload/route guard in the page. */
  dirty?: boolean;
  id?: string;
};

export function SettingsSection({ title, description, children, footer, dirty, id }: SettingsSectionProps) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-title` : undefined} className={styles.section}>
      <div className={styles.sectionHead}>
        <h2 id={id ? `${id}-title` : undefined} className={styles.sectionTitle}>{title}</h2>
        {description ? <p className={styles.sectionDesc}>{description}</p> : null}
      </div>
      <div className={styles.sectionBody}>{children}</div>
      {footer ? <div className={styles.sectionFoot}>{dirty ? <span className={styles.dirty}>Unsaved changes</span> : <span />}<div className={styles.footActions}>{footer}</div></div> : null}
    </section>
  );
}

/** Phone entry point: list of sections linking to their own routes. */
export function SettingsSectionList({ sections }: { sections: SettingsNavItem[] }) {
  return (
    <ul className={styles.list}>
      {sections.map((s) => <li key={s.id}><Link href={s.href} className={cx(s.danger && styles.danger)}>{s.label}</Link></li>)}
    </ul>
  );
}

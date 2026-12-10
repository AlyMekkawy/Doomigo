import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import styles from "./PageHeader.module.css";

export type PageHeaderProps = {
  title: ReactNode;
  /** Shown from depth ≥ 2. Management shows breadcrumbs in its top bar instead — omit here. */
  breadcrumbs?: Array<{ label: string; href?: string }>;
  /** Overline above the title, e.g. "Itinerary". */
  overline?: ReactNode;
  /** One line under the title: counts, dates, owner. */
  meta?: ReactNode;
  /** Page actions — at most ONE primary. */
  actions?: ReactNode;
  /** Sibling views (Tabs / SegmentedControl) under the header. */
  views?: ReactNode;
  /** comfortable (consumer) · compact (management). */
  density?: "comfortable" | "compact";
  className?: string;
};

/** Shared page anatomy for every archetype: breadcrumb → h1 → meta → actions → views. */
export function PageHeader({ title, breadcrumbs, overline, meta, actions, views, density = "comfortable", className }: PageHeaderProps) {
  return (
    <div className={cx(styles.header, styles[density], className)}>
      {breadcrumbs?.length ? (
        <nav aria-label="Breadcrumb">
          <ol className={styles.crumbs}>
            {breadcrumbs.map((c, i) => (
              <li key={i}>{c.href && i < breadcrumbs.length - 1 ? <Link href={c.href}>{c.label}</Link> : <span aria-current="page">{c.label}</span>}</li>
            ))}
          </ol>
        </nav>
      ) : null}
      <div className={styles.row}>
        <div className={styles.titles}>
          {overline ? <span className="dg-overline">{overline}</span> : null}
          <h1 className={styles.title}>{title}</h1>
          {meta ? <div className={styles.meta}>{meta}</div> : null}
        </div>
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </div>
      {views ? <div className={styles.views}>{views}</div> : null}
    </div>
  );
}

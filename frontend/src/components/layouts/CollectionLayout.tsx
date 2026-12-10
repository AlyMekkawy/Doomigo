import type { ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import styles from "./CollectionLayout.module.css";

export type CollectionLayoutProps = {
  /** <PageHeader> with one primary (e.g. New itinerary) and views (Tabs for states, chips for types). */
  header: ReactNode;
  /** A <CollectionGrid> of cards, or an <EmptyState scene="noTrips">. */
  children: ReactNode;
  /** Load more / pagination. */
  footer?: ReactNode;
};

/** A4 · Collections & saved — My trips, Saved, My bookings, My stories. */
export function CollectionLayout({ header, children, footer }: CollectionLayoutProps) {
  return (
    <div className={styles.layout}>
      {header}
      <div>{children}</div>
      {footer ? <div className={styles.footer}>{footer}</div> : null}
    </div>
  );
}

/** Responsive card grid: auto-fit columns with a minimum card width. */
export function CollectionGrid({ children, min = 280, list = false, className }: { children: ReactNode; min?: number; list?: boolean; className?: string }) {
  return (
    <ul className={cx(styles.grid, list && styles.list, className)} style={{ ["--min" as string]: `${min}px` }}>
      {children}
    </ul>
  );
}

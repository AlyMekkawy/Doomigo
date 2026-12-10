import type { ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import styles from "./DetailLayout.module.css";

export type DetailLayoutProps = {
  /** Breadcrumb + title block (name, rating, location) + save/share. Use <PageHeader>. */
  header: ReactNode;
  /** Gallery / hero media (optional for records in S4). */
  media?: ReactNode;
  /** In-page anchors mirroring the sections, e.g. Overview · Rooms · Policies · Reviews. */
  anchors?: Array<{ id: string; label: string }>;
  /** Sections in a fixed order. Wrap each in <DetailSection id=…>. */
  children: ReactNode;
  /** Sticky action card: price, inputs, ONE primary. */
  aside?: ReactNode;
  /** Phone sticky bar: price summary + the primary action. */
  mobileBar?: ReactNode;
};

/** A5 · Entity details — hotel, flight, public itinerary, story, management record. */
export function DetailLayout({ header, media, anchors, children, aside, mobileBar }: DetailLayoutProps) {
  return (
    <div className={cx(styles.layout, Boolean(mobileBar) && styles.hasBar)}>
      {header}
      {media ? <div className={styles.media}>{media}</div> : null}
      <div className={cx(styles.body, !aside && styles.single)}>
        <div className={styles.main}>
          {anchors?.length ? (
            <nav aria-label="On this page" className={styles.anchors}>
              <ul>{anchors.map((a) => <li key={a.id}><a href={`#${a.id}`}>{a.label}</a></li>)}</ul>
            </nav>
          ) : null}
          {children}
        </div>
        {aside ? <aside className={styles.aside}><div className={styles.sticky}>{aside}</div></aside> : null}
      </div>
      {mobileBar ? <div className={styles.mobileBar}>{mobileBar}</div> : null}
    </div>
  );
}

export function DetailSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={styles.section}>
      <h2 id={`${id}-title`} className={styles.sectionTitle}>{title}</h2>
      {children}
    </section>
  );
}

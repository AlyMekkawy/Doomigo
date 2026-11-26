import type { ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Icon, type IconName } from "@/src/components/ui/Icon";
import styles from "./InboxLayout.module.css";

export type InboxLayoutProps = {
  /** Above the list: state segment (Open/Resolved), filters, sort. */
  listHeader?: ReactNode;
  /** <InboxItem> list (or an EmptyState). */
  list: ReactNode;
  /** Selected item detail. Omit for single-pane (consumer notifications). */
  detail?: ReactNode;
  /** Decision bar under the detail: Dismiss · Hide · Delete, or a reply composer. */
  decision?: ReactNode;
  /** Phones show list OR detail. True when an item is open. */
  hasSelection?: boolean;
  listLabel: string;
};

/**
 * A9 · Notification & moderation inbox. Master–detail ≥1024; phones push list → detail.
 * After a decision, open the next item automatically. J/K move through the queue.
 */
export function InboxLayout({ listHeader, list, detail, decision, hasSelection = false, listLabel }: InboxLayoutProps) {
  const single = !detail;
  return (
    <div className={cx(styles.layout, single && styles.single)} data-open={hasSelection || undefined}>
      <section aria-label={listLabel} className={styles.listPane}>
        {listHeader ? <div className={styles.listHeader}>{listHeader}</div> : null}
        <ul className={styles.list}>{list}</ul>
      </section>
      {!single ? (
        <section aria-label="Selected item" className={styles.detailPane}>
          <div className={styles.detail}>{detail}</div>
          {decision ? <div className={styles.decision}>{decision}</div> : null}
        </section>
      ) : null}
    </div>
  );
}

export type InboxItemProps = {
  icon: IconName;
  title: ReactNode;
  meta?: ReactNode;
  time: string;
  unread?: boolean;
  selected?: boolean;
  href?: string;
  onSelect?: () => void;
};

export function InboxItem({ icon, title, meta, time, unread, selected, href, onSelect }: InboxItemProps) {
  const body = (
    <>
      <span className={styles.icon}><Icon name={icon} size={16} /></span>
      <span className={styles.text}><span className={cx(styles.title, unread && styles.unread)}>{title}</span>{meta ? <span className={styles.meta}>{meta}</span> : null}</span>
      <span className={styles.side}><span>{time}</span>{unread ? <span className={styles.dot}><span className="dg-sr-only">Unread</span></span> : null}</span>
    </>
  );
  return (
    <li>
      {href ? (
        <a href={href} className={cx(styles.item, selected && styles.selected)} aria-current={selected ? "true" : undefined}>{body}</a>
      ) : (
        <button type="button" onClick={onSelect} className={cx(styles.item, selected && styles.selected)} aria-current={selected ? "true" : undefined}>{body}</button>
      )}
    </li>
  );
}

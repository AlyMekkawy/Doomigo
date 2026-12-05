import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Badge } from "@/src/components/ui/Badge";
import { Icon, type IconName } from "@/src/components/ui/Icon";
import styles from "./InboxLayout.module.css";

export type InboxLayoutProps = {
  /** Above the list: state segment (Open/Resolved), filters, sort. */
  listHeader?: ReactNode;
  /** <InboxItem> list (or an EmptyState). */
  list: ReactNode;
  /** Below the list, e.g. Pagination (it can't go inside the <ul>). */
  listFooter?: ReactNode;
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
export function InboxLayout({ listHeader, list, listFooter, detail, decision, hasSelection = false, listLabel }: InboxLayoutProps) {
  const single = !detail;
  return (
    <div className={cx(styles.layout, single && styles.single)} data-open={hasSelection || undefined}>
      <section aria-label={listLabel} className={styles.listPane}>
        {listHeader ? <div className={styles.listHeader}>{listHeader}</div> : null}
        <ul className={styles.list}>{list}</ul>
        {listFooter ? <div className={styles.listFooter}>{listFooter}</div> : null}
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
  /** The row becomes a link. */
  href?: string;
  /** Without href the row becomes a button. With href it also runs when the link is clicked. */
  onSelect?: () => void;
  /** A separate control beside the row, e.g. "Mark as read". Never nested inside the link or button. */
  action?: ReactNode;
};

/** With neither href nor onSelect the row is plain content, so nothing looks clickable that isn't. */
export function InboxItem({ icon, title, meta, time, unread, selected, href, onSelect, action }: InboxItemProps) {
  const body = (
    <>
      <span className={styles.icon}><Icon name={icon} size={16} /></span>
      <span className={styles.text}><span className={cx(styles.title, unread && styles.unread)}>{title}</span>{meta ? <span className={styles.meta}>{meta}</span> : null}</span>
      <span className={styles.side}><span>{time}</span>{unread ? <Badge tone="info">New</Badge> : null}</span>
    </>
  );
  const className = cx(styles.item, selected && styles.selected);
  const current = selected ? "true" : undefined;
  return (
    <li className={styles.row}>
      {href ? (
        <Link href={href} onClick={onSelect} className={className} aria-current={current}>{body}</Link>
      ) : onSelect ? (
        <button type="button" onClick={onSelect} className={className} aria-current={current}>{body}</button>
      ) : (
        <div className={cx(className, styles.plain)} aria-current={current}>{body}</div>
      )}
      {action ? <div className={styles.action}>{action}</div> : null}
    </li>
  );
}

import type { ReactNode } from "react";
import styles from "./DataTableLayout.module.css";

export type DataTableLayoutProps = {
  /** <PageHeader density="compact"> with count and ONE primary (e.g. Create moderator). */
  header: ReactNode;
  /** Saved views (Tabs): All · Travelers · Moderators · Suspended. */
  views?: ReactNode;
  /** Search input + filter menus (left), Columns / Export (right). */
  toolbar?: ReactNode;
  toolbarEnd?: ReactNode;
  /** Shown when rows are selected. */
  selectedCount?: number;
  bulkActions?: ReactNode;
  onClearSelection?: () => void;
  /** <DataTable> */
  children: ReactNode;
  /** <Pagination> */
  pagination?: ReactNode;
  /** Row detail drawer (Dialog placement="right"). */
  drawer?: ReactNode;
};

/** A7 · Management data table layout. Keep views, filters, sort and page in the URL. */
export function DataTableLayout({ header, views, toolbar, toolbarEnd, selectedCount = 0, bulkActions, onClearSelection, children, pagination, drawer }: DataTableLayoutProps) {
  return (
    <div className={styles.layout}>
      {header}
      {views}
      {toolbar || toolbarEnd ? <div className={styles.toolbar} role="toolbar" aria-label="Table tools"><div className={styles.group}>{toolbar}</div><div className={styles.group}>{toolbarEnd}</div></div> : null}
      {selectedCount > 0 ? (
        <div className={styles.bulk} role="region" aria-label="Bulk actions">
          <strong>{selectedCount} selected</strong>
          <span className={styles.spacer} />
          {bulkActions}
          {onClearSelection ? <button type="button" className={styles.clear} onClick={onClearSelection}>Clear</button> : null}
        </div>
      ) : null}
      <div>
        {children}
        {pagination}
      </div>
      {drawer}
    </div>
  );
}

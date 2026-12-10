"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Icon } from "@/src/components/ui/Icon";
import { IconButton } from "@/src/components/ui/Button";
import styles from "./DataTable.module.css";

export type Column<T> = {
  id: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Numbers, money, counts. */
  align?: "start" | "end";
  sortable?: boolean;
  /** Hidden below 768px when the table renders as cards. */
  primary?: boolean;
  width?: string;
};

export type SortState = { columnId: string; direction: "asc" | "desc" } | null;

export type DataTableProps<T> = {
  /** Accessible table caption (can be visually hidden). */
  caption: string;
  columns: Column<T>[];
  rows: T[];
  getRowId: (row: T) => string;
  /** Selection enables checkboxes + bulk bar. */
  selected?: Set<string>;
  onSelectedChange?: (ids: Set<string>) => void;
  sort?: SortState;
  onSortChange?: (sort: SortState) => void;
  /** Row click opens a detail drawer (keyboard: the row's name cell is a button). */
  onRowOpen?: (row: T) => void;
  /** Row overflow menu (Popover/MenuList). */
  rowActions?: (row: T) => ReactNode;
  /** Loading → skeleton rows; empty → pass an <EmptyState compact>. */
  loading?: boolean;
  empty?: ReactNode;
};

/**
 * A7 · Management data table. 14px, 44px rows, sticky header, numbers right-aligned.
 * Phones (<768): rows render as stacked cards using the `primary` column as the title.
 */
export function DataTable<T>({ caption, columns, rows, getRowId, selected, onSelectedChange, sort, onSortChange, onRowOpen, rowActions, loading, empty }: DataTableProps<T>) {
  const selectable = Boolean(selected && onSelectedChange);
  const allIds = rows.map(getRowId);
  const allSelected = selectable && allIds.length > 0 && allIds.every((id) => selected!.has(id));
  const toggle = (id: string) => {
    const next = new Set(selected); if (next.has(id)) next.delete(id); else next.add(id); onSelectedChange!(next);
  };
  const sortBy = (c: Column<T>) => {
    if (!onSortChange || !c.sortable) return;
    onSortChange(sort?.columnId === c.id ? { columnId: c.id, direction: sort.direction === "asc" ? "desc" : "asc" } : { columnId: c.id, direction: "asc" });
  };

  if (!loading && rows.length === 0 && empty) return <div className={styles.frame}>{empty}</div>;

  return (
    <div className={styles.frame}>
      <div className={styles.scroll} tabIndex={0} role="region" aria-label={caption}>
        <table className={styles.table}>
          <caption className="dg-sr-only">{caption}</caption>
          <thead>
            <tr>
              {selectable ? <th scope="col" className={styles.check}><input type="checkbox" aria-label="Select all rows" checked={allSelected} onChange={() => onSelectedChange!(allSelected ? new Set() : new Set(allIds))} /></th> : null}
              {columns.map((c) => {
                const dir = sort?.columnId === c.id ? sort.direction : undefined;
                return (
                  <th key={c.id} scope="col" style={{ width: c.width }} className={cx(c.align === "end" && styles.end)} aria-sort={dir ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                    {c.sortable && onSortChange ? (
                      <button type="button" className={styles.sort} onClick={() => sortBy(c)}>
                        {c.header}<Icon name="chevronDown" size={16} className={cx(styles.sortIcon, dir === "asc" && styles.asc, !dir && styles.unsorted)} />
                      </button>
                    ) : c.header}
                  </th>
                );
              })}
              {rowActions ? <th scope="col"><span className="dg-sr-only">Actions</span></th> : null}
            </tr>
          </thead>
          <tbody aria-busy={loading || undefined}>
            {loading
              ? Array.from({ length: 6 }, (_, i) => (
                  <tr key={i} className={styles.skelRow}>{selectable ? <td /> : null}{columns.map((c) => <td key={c.id}><span className={styles.skel} /></td>)}{rowActions ? <td /> : null}</tr>
                ))
              : rows.map((r) => {
                  const id = getRowId(r);
                  const isSel = selected?.has(id);
                  return (
                    <tr key={id} className={cx(isSel && styles.selected)}>
                      {selectable ? <td className={styles.check}><input type="checkbox" aria-label="Select row" checked={isSel} onChange={() => toggle(id)} /></td> : null}
                      {columns.map((c, ci) => (
                        <td key={c.id} className={cx(c.align === "end" && styles.end, c.primary && styles.primaryCell)} data-label={c.header}>
                          {ci === 0 && onRowOpen ? <button type="button" className={styles.open} onClick={() => onRowOpen(r)}>{c.cell(r)}</button> : c.cell(r)}
                        </td>
                      ))}
                      {rowActions ? <td className={styles.actions}>{rowActions(r)}</td> : null}
                    </tr>
                  );
                })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export type PaginationProps = {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  /** "sm" (36px) only in dense admin tables (09-components); traveler pages pass "md" for 44px targets. */
  size?: "sm" | "md";
};

export function Pagination({ page, pageSize, total, onPageChange, size = "sm" }: PaginationProps) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const last = Math.max(1, Math.ceil(total / pageSize));
  const navRef = useRef<HTMLElement>(null);
  const moveFocus = useRef(false);
  // The button just pressed becomes disabled at the first or last page; a disabled button drops
  // focus to <body>, so hand it to the other arrow.
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    const [prev, next] = navRef.current?.querySelectorAll("button") ?? [];
    if (page >= last) prev?.focus();
    else if (page <= 1) next?.focus();
  }, [page, last]);
  const go = (to: number) => {
    moveFocus.current = to <= 1 || to >= last;
    onPageChange(to);
  };
  return (
    <nav ref={navRef} aria-label="Pagination" className={cx(styles.pagination, size === "md" && styles.roomy)}>
      <span>{from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()}</span>
      <span className={styles.pages}>
        <IconButton icon="chevronLeft" label="Previous page" size={size} disabled={page <= 1} onClick={() => go(page - 1)} />
        <span aria-current="page">Page {page} of {last}</span>
        <IconButton icon="chevronRight" label="Next page" size={size} disabled={page >= last} onClick={() => go(page + 1)} />
      </span>
    </nav>
  );
}

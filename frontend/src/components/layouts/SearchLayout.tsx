"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/src/components/ui/Button";
import { Dialog } from "@/src/components/ui/Dialog";
import { Icon } from "@/src/components/ui/Icon";
import styles from "./SearchLayout.module.css";

export type ActiveFilter = { id: string; label: string; onRemove: () => void };

export type SearchLayoutProps = {
  /** Editable search summary (never a dead header). */
  summary: ReactNode;
  /** Filter controls. Show the 4 most-used; fold the rest behind a "More filters" disclosure. */
  filters?: ReactNode;
  /** e.g. "38 stays" — announced politely when it changes. */
  resultsLabel: string;
  activeFilters?: ActiveFilter[];
  onClearFilters?: () => void;
  /** Sort control and optional list/map toggle. */
  sort?: ReactNode;
  /** Results list (cards) + load-more / pagination, or an EmptyState. */
  children: ReactNode;
  /** Phone filter sheet footer button label, e.g. "Show 38 stays". */
  showResultsLabel?: string;
};

/**
 * A3 · Search & filtered results — flights, hotels, stories, public itineraries.
 * Summary → filter rail (≥1024; bottom sheet below) → results header (count, chips, sort) → results.
 * Keep query, filters and sort in the URL.
 */
export function SearchLayout({ summary, filters, resultsLabel, activeFilters = [], onClearFilters, sort, children, showResultsLabel }: SearchLayoutProps) {
  const [sheet, setSheet] = useState(false);
  return (
    <div className={styles.layout}>
      <div className={styles.summary}>{summary}</div>
      {filters ? (
        <aside aria-label="Filters" className={styles.rail}>
          <div className={styles.railHead}><h2>Filters</h2>{activeFilters.length && onClearFilters ? <button type="button" onClick={onClearFilters}>Clear all</button> : null}</div>
          {filters}
        </aside>
      ) : null}
      <section aria-label="Results" className={styles.results}>
        <div className={styles.resultsHead}>
          <p role="status" className={styles.count}><strong>{resultsLabel}</strong>{activeFilters.length ? <span> · {activeFilters.length} filter{activeFilters.length > 1 ? "s" : ""} on</span> : null}</p>
          <div className={styles.tools}>
            {filters ? <Button size="sm" iconStart="filters" className={styles.filterBtn} onClick={() => setSheet(true)}>Filters{activeFilters.length ? ` (${activeFilters.length})` : ""}</Button> : null}
            {sort}
          </div>
        </div>
        {activeFilters.length ? (
          <ul className={styles.chips} aria-label="Active filters">
            {activeFilters.map((f) => (
              <li key={f.id}><button type="button" onClick={f.onRemove} aria-label={`Remove filter: ${f.label}`}>{f.label}<Icon name="close" size={16} /></button></li>
            ))}
          </ul>
        ) : null}
        <div className={styles.list}>{children}</div>
      </section>
      {filters ? (
        <Dialog open={sheet} onClose={() => setSheet(false)} placement="bottom" title="Filters"
          footer={<>{onClearFilters ? <Button variant="ghost" onClick={onClearFilters}>Clear all</Button> : null}<Button variant="primary" onClick={() => setSheet(false)}>{showResultsLabel ?? `Show ${resultsLabel}`}</Button></>}>
          {filters}
        </Dialog>
      ) : null}
    </div>
  );
}

/** One filter group inside the rail or sheet. */
export function FilterGroup({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className={styles.group}>
      <legend className="dg-overline">{legend}</legend>
      {children}
    </fieldset>
  );
}

"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Icon } from "@/src/components/ui/Icon";
import { SkipLink } from "./SkipLink";
import shell from "./Shell.module.css";
import styles from "./WorkspaceShell.module.css";

export type SaveStatus = "saved" | "unsaved" | "saving" | "offline" | "error";
export type WorkspacePanel = "canvas" | "outline" | "context";
const SAVE_TEXT: Record<SaveStatus, string> = { saved: "Saved", unsaved: "Not saved", saving: "Saving…", offline: "Offline — changes will sync", error: "Couldn’t save — retrying" };

export type WorkspaceShellProps = {
  /** The document being edited (canvas). */
  children: ReactNode;
  /** "Itinerary" or "Story". */
  kind: string;
  /** Document title — pass an editable input if renaming happens here. */
  title: ReactNode;
  backHref: string;
  backLabel: string;
  saveStatus: SaveStatus;
  /** Shown after "Saved" or "Not saved", e.g. "just now", "text kept in this tab". */
  savedAgo?: string;
  /** Right side of the bar: visibility badge, undo, Preview (ghost), Publish (primary). */
  actions: ReactNode;
  /** Left panel: days, sections. */
  outline?: ReactNode;
  outlineLabel?: string;
  /** Right panel: budget/map/bookings for itineraries; post settings for stories. */
  context?: ReactNode;
  contextLabel?: string;
  /** Phone bottom bar actions (e.g. Add activity + Publish). */
  mobileActions?: ReactNode;
  activePanel?: WorkspacePanel;
  onPanelChange?: (panel: WorkspacePanel) => void;
  saveErrorLabel?: string;
};

/**
 * S5 · Workspace shell — itinerary planning and story authoring.
 * Doc bar (back · kind/title · save status · actions) · outline | canvas | context.
 * ≥1024 three panels · 768–1023 context becomes a toggle · <768 segments switch panels.
 */
export function WorkspaceShell({
  children, kind, title, backHref, backLabel, saveStatus, savedAgo, actions,
  outline, outlineLabel = "Outline", context, contextLabel = "Details", mobileActions, activePanel, onPanelChange, saveErrorLabel,
}: WorkspaceShellProps) {
  const [innerPanel, setInnerPanel] = useState<WorkspacePanel>("canvas");
  const panel = activePanel ?? innerPanel;
  const setPanel = (next: WorkspacePanel) => { setInnerPanel(next); onPanelChange?.(next); };
  const segments = [
    { id: "canvas" as const, label: kind === "Story" ? "Write" : "Plan" },
    ...(outline ? [{ id: "outline" as const, label: outlineLabel }] : []),
    ...(context ? [{ id: "context" as const, label: contextLabel }] : []),
  ];
  return (
    <div className={styles.shell}>
      <SkipLink />
      <header className={styles.bar}>
        <Link href={backHref} className={styles.back} aria-label={backLabel}><Icon name="chevronLeft" size={16} /><span>{backLabel}</span></Link>
        <span className={styles.divider} aria-hidden="true" />
        <div className={styles.title}><span className="dg-overline">{kind}</span><span className={styles.titleText}>{title}</span></div>
        <span role="status" className={cx(styles.save, styles[saveStatus])}>
          <Icon name={saveStatus === "saved" ? "check" : saveStatus === "unsaved" ? "pen" : saveStatus === "saving" ? "clock" : saveStatus === "offline" ? "cloudOff" : "warning"} size={16} />
          {saveStatus === "error" && saveErrorLabel ? saveErrorLabel : SAVE_TEXT[saveStatus]}{(saveStatus === "saved" || saveStatus === "unsaved") && savedAgo ? ` · ${savedAgo}` : ""}
        </span>
        <div className={styles.actions}>{actions}</div>
      </header>

      {segments.length > 1 ? (
        <div className={styles.segments} role="group" aria-label="Workspace panels" onKeyDown={(event) => {
          const index = segments.findIndex((segment) => segment.id === panel);
          const next = event.key === "ArrowRight" ? (index + 1) % segments.length : event.key === "ArrowLeft" ? (index + segments.length - 1) % segments.length : event.key === "Home" ? 0 : event.key === "End" ? segments.length - 1 : -1;
          if (next < 0) return;
          event.preventDefault(); setPanel(segments[next].id);
          event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
        }}>
          {segments.map((s) => (
            <button key={s.id} type="button" aria-pressed={panel === s.id} className={cx(styles.segment, panel === s.id && styles.segmentOn)} onClick={() => setPanel(s.id)}>{s.label}</button>
          ))}
        </div>
      ) : null}

      <div className={styles.body} data-panel={panel}>
        {outline ? <aside aria-label={outlineLabel} className={styles.outline}>{outline}</aside> : null}
        <main id="main" tabIndex={-1} className={cx(shell.main, styles.canvas)}>{children}</main>
        {context ? <aside aria-label={contextLabel} className={styles.context}>{context}</aside> : null}
      </div>

      {mobileActions ? <div className={styles.mobileBar}>{mobileActions}</div> : null}
    </div>
  );
}

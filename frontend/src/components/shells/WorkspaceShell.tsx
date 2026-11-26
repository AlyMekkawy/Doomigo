"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Icon } from "@/src/components/ui/Icon";
import { SkipLink } from "./SkipLink";
import shell from "./Shell.module.css";
import styles from "./WorkspaceShell.module.css";

export type SaveStatus = "saved" | "saving" | "offline" | "error";
const SAVE_TEXT: Record<SaveStatus, string> = { saved: "Saved", saving: "Saving…", offline: "Offline — changes will sync", error: "Couldn’t save — retrying" };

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
  /** e.g. "just now", "2 min ago". */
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
};

/**
 * S5 · Workspace shell — itinerary planning and story authoring.
 * Doc bar (back · kind/title · save status · actions) · outline | canvas | context.
 * ≥1024 three panels · 768–1023 context becomes a toggle · <768 segments switch panels.
 */
export function WorkspaceShell({
  children, kind, title, backHref, backLabel, saveStatus, savedAgo, actions,
  outline, outlineLabel = "Outline", context, contextLabel = "Details", mobileActions,
}: WorkspaceShellProps) {
  const [panel, setPanel] = useState<"canvas" | "outline" | "context">("canvas");
  const segments = [
    { id: "canvas" as const, label: kind === "Story" ? "Write" : "Plan" },
    ...(outline ? [{ id: "outline" as const, label: outlineLabel }] : []),
    ...(context ? [{ id: "context" as const, label: contextLabel }] : []),
  ];
  return (
    <div className={styles.shell}>
      <SkipLink />
      <header className={styles.bar}>
        <Link href={backHref} className={styles.back}><Icon name="chevronLeft" size={16} /><span>{backLabel}</span></Link>
        <span className={styles.divider} aria-hidden="true" />
        <div className={styles.title}><span className="dg-overline">{kind}</span><span className={styles.titleText}>{title}</span></div>
        <span role="status" className={cx(styles.save, styles[saveStatus])}>
          <Icon name={saveStatus === "saved" ? "check" : saveStatus === "saving" ? "clock" : saveStatus === "offline" ? "cloudOff" : "warning"} size={16} />
          {SAVE_TEXT[saveStatus]}{saveStatus === "saved" && savedAgo ? ` · ${savedAgo}` : ""}
        </span>
        <div className={styles.actions}>{actions}</div>
      </header>

      {segments.length > 1 ? (
        <div className={styles.segments} role="tablist" aria-label="Workspace panels">
          {segments.map((s) => (
            <button key={s.id} type="button" role="tab" aria-selected={panel === s.id} className={cx(styles.segment, panel === s.id && styles.segmentOn)} onClick={() => setPanel(s.id)}>{s.label}</button>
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

"use client";

import { Alert, Button, TextArea } from "@/src/components/ui";
import { MAX_NOTE_LENGTH } from "../domain/content-report.rules";
import type { ResolutionAction } from "../domain/content-report.types";
import styles from "./content-reports-view.module.css";

export type ReportDecisionBarProps = {
  note: string;
  onNoteChange: (note: string) => void;
  noteError?: string;
  /** An error from the last decision on this report (e.g. a now-private itinerary can only be dismissed). */
  error?: string;
  /** The action in flight, if any. */
  pending: ResolutionAction | null;
  /** True while the list is refreshing after a decision. */
  disabled?: boolean;
  onDecide: (action: Exclude<ResolutionAction, "DELETED">) => void;
  /** Delete asks first (GEN-03), so the page opens its ConfirmDialog. */
  onRequestDelete: () => void;
};

/** A9 decision bar: Dismiss · Hide · Delete, mapped to the backend ResolutionAction (GEN-10). */
export function ReportDecisionBar({
  note,
  onNoteChange,
  noteError,
  error,
  pending,
  disabled,
  onDecide,
  onRequestDelete,
}: ReportDecisionBarProps) {
  const busy = pending !== null || disabled;
  return (
    <div className={styles.decisionBar}>
      {error ? (
        <Alert tone="danger" title="Couldn't resolve this report">
          {error}
        </Alert>
      ) : null}
      <TextArea
        label="Internal note"
        optional
        rows={2}
        maxLength={MAX_NOTE_LENGTH}
        value={note}
        onChange={(e) => onNoteChange(e.target.value)}
        hint={`${note.length}/${MAX_NOTE_LENGTH}`}
        help="Saved with the report and in the audit log. The content owner never sees it."
        error={noteError}
      />
      <div className={styles.decisionActions} role="group" aria-label="Resolve this report">
        <Button
          variant="secondary"
          onClick={() => onDecide("DISMISSED")}
          loading={pending === "DISMISSED"}
          loadingLabel="Dismissing…"
          disabled={busy && pending !== "DISMISSED"}
        >
          Dismiss
        </Button>
        <Button
          variant="secondary"
          onClick={() => onDecide("HIDDEN")}
          loading={pending === "HIDDEN"}
          loadingLabel="Hiding…"
          disabled={busy && pending !== "HIDDEN"}
        >
          Hide content
        </Button>
        <Button
          variant="secondary" // DESIGN.md: the danger fill is only for the confirm step
          onClick={onRequestDelete}
          loading={pending === "DELETED"}
          loadingLabel="Deleting…"
          disabled={busy && pending !== "DELETED"}
        >
          Delete content
        </Button>
      </div>
    </div>
  );
}

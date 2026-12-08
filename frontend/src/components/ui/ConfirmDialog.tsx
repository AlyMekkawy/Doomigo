"use client";

import { useState, type ReactNode } from "react";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { TextField } from "./Field";
import styles from "./ConfirmDialog.module.css";

export type ConfirmDialogProps = {
  open: boolean;
  onCancel: () => void;
  /** May return a promise; the dialog shows a busy state and blocks dismissal until it settles. */
  onConfirm: () => void | Promise<void>;
  /** Ask the question: "Cancel your Paris booking?" */
  title: ReactNode;
  /** State the consequence, with numbers: refund amount, what is lost, whether it can be undone. Plain text: it renders in a <p>. */
  body?: ReactNode;
  /** Block content (a list of effects, a reason field) shown below the body. */
  children?: ReactNode;
  /** Small overline above the title, e.g. the booking reference. */
  kicker?: ReactNode;
  /** Key facts (refund, dates, card) as a two-column list. */
  details?: Array<{ label: ReactNode; value: ReactNode }>;
  /** destructive → red confirm button. neutral → midnight. */
  tone?: "neutral" | "destructive";
  /** Repeat the verb: "Cancel booking", never "OK". */
  confirmLabel: string;
  cancelLabel?: string;
  busyLabel?: string;
  /** Type-to-confirm for permanent deletions of user-created content. */
  confirmText?: string;
  /** Error from the last attempt, shown inside the dialog. */
  error?: ReactNode;
};

/** Ask before irreversible or costly actions only. Reversible actions use an Undo toast instead. */
export function ConfirmDialog({
  open, onCancel, onConfirm, title, body, children, kicker, details, tone = "neutral",
  confirmLabel, cancelLabel = "Cancel", busyLabel = "Working…", confirmText, error,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const locked = Boolean(confirmText) && typed.trim().toLowerCase() !== confirmText!.toLowerCase();

  const close = () => { if (!busy) { setTyped(""); onCancel(); } };
  const confirm = async () => {
    setBusy(true);
    try { await onConfirm(); setTyped(""); } finally { setBusy(false); }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      dismissible={!busy}
      hideCloseButton
      size="sm"
      title={<>{kicker ? <span className={styles.kicker}>{kicker}</span> : null}{title}</>}
      description={body}
      footer={
        <>
          {/* autoFocus on the safe option: Enter never triggers the destructive path by accident. */}
          <Button variant="ghost" onClick={close} disabled={busy} autoFocus>{cancelLabel}</Button>
          <Button variant={tone === "destructive" ? "danger" : "strong"} onClick={confirm} loading={busy} loadingLabel={busyLabel} disabled={locked}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
      {details?.length ? (
        <dl className={styles.details}>
          {details.map((d, i) => (
            <div key={i} className={styles.row}><dt>{d.label}</dt><dd>{d.value}</dd></div>
          ))}
        </dl>
      ) : null}
      {confirmText ? (
        <TextField label={<>Type <strong>{confirmText}</strong> to confirm</>} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
      ) : null}
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
    </Dialog>
  );
}

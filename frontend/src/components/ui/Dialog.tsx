"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { IconButton } from "./Button";
import styles from "./Dialog.module.css";

export type DialogProps = {
  open: boolean;
  /** Called on Esc, backdrop click, close button. Not called while `dismissible` is false. */
  onClose: () => void;
  title: ReactNode;
  /** Short consequence statement under the title. */
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons. Safe option first (left), commitment last. */
  footer?: ReactNode;
  /** center = dialog (max 560px) · bottom = sheet (filters, sort) · left/right = drawer (navigation, record details). */
  placement?: "center" | "bottom" | "left" | "right";
  size?: "sm" | "md";
  /** Set false while a request is in flight. */
  dismissible?: boolean;
  /** Hides the × button (confirmations already have a Cancel button). */
  hideCloseButton?: boolean;
  className?: string;
};

/**
 * Modal built on native <dialog>: focus is trapped, background is inert, Esc closes,
 * and focus returns to the trigger. Level-3 elevation over a midnight scrim.
 * No mascot inside dialogs.
 */
export function Dialog({
  open, onClose, title, description, children, footer, placement = "center", size = "md",
  dismissible = true, hideCloseButton, className,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={cx(styles.dialog, styles[placement], styles[size], className)}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => { e.preventDefault(); if (dismissible) onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget && dismissible) onClose(); }}
    >
      <div className={styles.inner}>
        {placement === "bottom" ? <span className={styles.grabber} aria-hidden="true" /> : null}
        <header className={styles.header}>
          <h2 id={titleId} className={styles.title}>{title}</h2>
          {!hideCloseButton ? <IconButton icon="close" label="Close" onClick={onClose} disabled={!dismissible} /> : null}
        </header>
        {/* A div, not a p: callers pass lists and fields, which a paragraph cannot contain. */}
        {description ? <div id={descId} className={styles.description}>{description}</div> : null}
        {children ? <div className={styles.body}>{children}</div> : null}
        {footer ? <footer className={styles.footer}>{footer}</footer> : null}
      </div>
    </dialog>
  );
}

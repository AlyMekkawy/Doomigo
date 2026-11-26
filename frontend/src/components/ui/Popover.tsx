"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import styles from "./Popover.module.css";

export type PopoverProps = {
  /** Renders the trigger. Spread `props` onto a <button>. */
  trigger: (props: { "aria-expanded": boolean; "aria-controls": string; onClick: () => void }) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  /** Accessible name for the panel. */
  label: string;
  align?: "start" | "end";
  width?: number;
  className?: string;
};

/**
 * Disclosure panel anchored to a button (account menu, notifications preview).
 * Closes on Esc (focus returns to the trigger), outside click, and link activation.
 */
export function Popover({ trigger, children, label, align = "end", width = 320, className }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      root.current?.querySelector<HTMLButtonElement>("[aria-controls]")?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const close = () => setOpen(false);
  return (
    <div ref={root} className={cx(styles.root, className)}>
      {trigger({ "aria-expanded": open, "aria-controls": id, onClick: () => setOpen((o) => !o) })}
      <div id={id} role="region" aria-label={label} hidden={!open} className={cx(styles.panel, styles[align])} style={{ width }}
        onClick={(e) => { if ((e.target as HTMLElement).closest("a")) close(); }}>
        {typeof children === "function" ? children(close) : children}
      </div>
    </div>
  );
}

/** Vertical list of links/buttons inside a Popover. */
export function MenuList({ children }: { children: ReactNode }) {
  return <ul className={styles.menu}>{children}</ul>;
}

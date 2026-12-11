"use client";

import { useEffect, useId, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import styles from "./Popover.module.css";

export type PopoverProps = {
  /** Renders the trigger. Spread `props` onto a <button>. */
  trigger: (props: { "aria-expanded": boolean; "aria-controls": string; onClick: (event: ReactMouseEvent<HTMLElement>) => void }) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  /** Accessible name for the panel. */
  label: string;
  align?: "start" | "end";
  width?: number;
  className?: string;
};

/**
 * Disclosure panel anchored to a button (account menu, notifications preview).
 * Closes on Esc (focus returns to the trigger), outside click, and link activation. Opens toward the
 * side with room: a panel that would cross the edge of a scrolling container (which clips it) or the
 * window flips to the other alignment.
 */
export function Popover({ trigger, children, label, align = "end", width = 320, className }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState(align);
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
      {trigger({
        "aria-expanded": open,
        "aria-controls": id,
        onClick: (event) => {
          if (!open) setSide(sideWithRoom(event.currentTarget, align, width));
          setOpen((o) => !o);
        },
      })}
      <div id={id} role="region" aria-label={label} hidden={!open} className={cx(styles.panel, styles[side])} style={{ width }}
        onClick={(e) => { if ((e.target as HTMLElement).closest("a")) close(); }}>
        {typeof children === "function" ? children(close) : children}
      </div>
    </div>
  );
}

/** The alignment to open with: `align`, unless the panel would then cross the nearest clipping edge. */
function sideWithRoom(anchor: HTMLElement, align: "start" | "end", width: number): "start" | "end" {
  let left = 0;
  let right = window.innerWidth;
  for (let el = anchor.parentElement; el; el = el.parentElement) {
    if (getComputedStyle(el).overflowX === "visible") continue;
    const box = el.getBoundingClientRect();
    left = Math.max(left, box.left);
    right = Math.min(right, box.right);
  }
  const at = anchor.getBoundingClientRect();
  const panel = Math.min(width, window.innerWidth - 24);
  if (align === "end" && at.right - panel < left && at.left + panel <= right) return "start";
  if (align === "start" && at.left + panel > right && at.right - panel >= left) return "end";
  return align;
}

/** Vertical list of links/buttons inside a Popover. */
export function MenuList({ children }: { children: ReactNode }) {
  return <ul className={styles.menu}>{children}</ul>;
}

"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import type { Tone } from "@/src/lib/status";
import { Icon, type IconName } from "./Icon";
import styles from "./Toast.module.css";

export type ToastOptions = {
  title: string;
  description?: string;
  tone?: Tone;
  /** One action, typically "Undo" or "Retry". */
  action?: { label: string; onAction: () => void };
  /**
   * ms. Default 6000. Failures and toasts with an action (Undo, Retry) default to sticky (0): a keyboard
   * user reaches the region after the whole page, so a timed Undo would be gone first (WCAG 2.1.1, 2.2.1).
   */
  duration?: number;
};

type ToastItem = ToastOptions & { id: number };
type ToastApi = { toast: (t: ToastOptions) => number; dismiss: (id: number) => void };

const ToastContext = createContext<ToastApi | null>(null);
const ICON: Record<Tone, IconName> = { success: "success", warning: "clock", danger: "error", info: "info", neutral: "info" };
const MAX_VISIBLE = 3;

/** Mount once in the root layout. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const toast = useCallback((t: ToastOptions) => {
    const id = nextId.current++;
    setItems((xs) => [...xs, { ...t, id }].slice(-MAX_VISIBLE));
    return id;
  }, []);
  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div role="region" className={styles.region} aria-label="Notifications">
        <div aria-live="polite" className={styles.stack}>
          {items.filter((t) => t.tone !== "danger").map((t) => <ToastCard key={t.id} item={t} onDismiss={dismiss} />)}
        </div>
        <div aria-live="assertive" className={styles.stack}>
          {items.filter((t) => t.tone === "danger").map((t) => <ToastCard key={t.id} item={t} onDismiss={dismiss} />)}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

/** const { toast } = useToast(); toast({ title: "Removed Lisbon", action: { label: "Undo", onAction: restore } }) */
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: (id: number) => void }) {
  const tone = item.tone ?? "neutral";
  const duration = item.duration ?? (tone === "danger" || item.action ? 0 : 6000);
  const [paused, setPaused] = useState(false);
  const remaining = useRef(duration);
  const started = useRef(0);

  useEffect(() => {
    if (!duration || paused) return;
    started.current = Date.now();
    const t = window.setTimeout(() => onDismiss(item.id), remaining.current);
    return () => {
      window.clearTimeout(t);
      remaining.current -= Date.now() - started.current;
    };
  }, [duration, paused, item.id, onDismiss]);

  return (
    <div
      className={cx(styles.toast, styles[tone])}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <Icon name={ICON[tone]} size={20} className={styles.icon} />
      <div className={styles.text}>
        <strong>{item.title}</strong>
        {item.description ? <span>{item.description}</span> : null}
      </div>
      {item.action ? (
        <button type="button" className={styles.action} onClick={() => { item.action!.onAction(); onDismiss(item.id); }}>
          {item.action.label}
        </button>
      ) : null}
      <button type="button" className={styles.close} aria-label="Dismiss notification" onClick={() => onDismiss(item.id)}>
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

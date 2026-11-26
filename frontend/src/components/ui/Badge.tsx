import type { ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { statusDisplay, type StatusKind, type Tone, STATUS_DISPLAY } from "@/src/lib/status";
import { Icon, type IconName } from "./Icon";
import styles from "./Badge.module.css";

export type BadgeProps = { tone?: Tone; icon?: IconName; children: ReactNode; className?: string };

/** Small pill label. Pair a tone with an icon or a clear word — never colour alone. */
export function Badge({ tone = "neutral", icon, children, className }: BadgeProps) {
  return (
    <span className={cx(styles.badge, styles[tone], className)}>
      {icon ? <Icon name={icon} size={16} className={styles.icon} /> : null}
      {children}
    </span>
  );
}

export type StatusBadgeProps<K extends StatusKind> = { kind: K; status: keyof (typeof STATUS_DISPLAY)[K]; className?: string };

/** Renders any backend status enum with the shared label/colour/icon mapping. */
export function StatusBadge<K extends StatusKind>({ kind, status, className }: StatusBadgeProps<K>) {
  const d = statusDisplay(kind, status);
  return <Badge tone={d.tone} icon={d.icon} className={className}>{d.label}</Badge>;
}

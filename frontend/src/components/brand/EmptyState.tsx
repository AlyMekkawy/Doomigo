import type { ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Scene, type SceneName } from "./Scene";
import styles from "./EmptyState.module.css";

export type EmptyStateProps = {
  scene?: SceneName;
  /** Plain headline: "No trips yet", "We can't find that hotel". */
  title: ReactNode;
  /** One or two sentences: why, and what to do next. */
  description?: ReactNode;
  /** Small factual line: filters on, error ref, last synced. */
  detail?: ReactNode;
  /** Always offer a way out: primary + optional ghost. */
  actions?: ReactNode;
  /** compact hides the illustration (admin tables, small panels). */
  compact?: boolean;
  headingLevel?: 2 | 3;
  className?: string;
};

/** Empty, error and success states (see the States component on the canvas). */
export function EmptyState({ scene = "noResults", title, description, detail, actions, compact, headingLevel = 2, className }: EmptyStateProps) {
  const H = headingLevel === 2 ? "h2" : "h3";
  return (
    <div className={cx(styles.state, compact && styles.compact, className)}>
      {!compact ? <Scene scene={scene} width={280} /> : null}
      <H className={styles.title}>{title}</H>
      {description ? <p className={styles.description}>{description}</p> : null}
      {detail ? <p className={styles.detail}>{detail}</p> : null}
      {actions ? <div className={styles.actions}>{actions}</div> : null}
    </div>
  );
}

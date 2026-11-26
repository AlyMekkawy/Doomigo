import type { CSSProperties, ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import styles from "./Skeleton.module.css";

export type SkeletonProps = {
  width?: CSSProperties["width"];
  height?: CSSProperties["height"];
  radius?: "xs" | "sm" | "md" | "lg" | "pill";
  className?: string;
};

/**
 * Placeholder shaped like the content. Show only for waits of 300ms–2s.
 * Wrap a group in <SkeletonGroup label="Loading flights"> so it is announced once.
 */
export function Skeleton({ width = "100%", height = 12, radius = "xs", className }: SkeletonProps) {
  return <span className={cx(styles.skeleton, styles[radius], className)} style={{ width, height }} aria-hidden="true" />;
}

export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  const widths = ["95%", "85%", "70%", "90%", "60%"];
  return (
    <span className={cx(styles.text, className)} aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} width={widths[i % widths.length]} />)}
    </span>
  );
}

export function SkeletonGroup({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="dg-sr-only">{label}</span>
      {children}
    </div>
  );
}

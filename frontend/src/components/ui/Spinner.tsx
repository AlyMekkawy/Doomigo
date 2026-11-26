import { cx } from "@/src/lib/cx";
import styles from "./Spinner.module.css";

export type SpinnerProps = {
  /** Diameter in px. */
  size?: number;
  /** Announced to screen readers. Pass "" when a parent already announces the busy state (e.g. a loading button). */
  label?: string;
  className?: string;
};

/** Inline ring spinner for 300ms–2s waits. Longer or unknown waits use <PlaneLoader>. */
export function Spinner({ size = 20, label = "Loading", className }: SpinnerProps) {
  return (
    <span className={cx(styles.wrap, className)} role={label ? "status" : undefined}>
      <span className={styles.ring} style={{ width: size, height: size }} aria-hidden="true" />
      {label ? <span className="dg-sr-only">{label}</span> : null}
    </span>
  );
}

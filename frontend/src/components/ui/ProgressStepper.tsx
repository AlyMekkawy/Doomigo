import { cx } from "@/src/lib/cx";
import { Icon } from "./Icon";
import styles from "./ProgressStepper.module.css";

export type ProgressStepperProps = {
  steps: string[];
  /** Zero-based index of the current step. */
  current: number;
  /** Accessible name, e.g. "Booking progress". */
  label?: string;
  className?: string;
};

/**
 * Flight-path stepper for any flow with 3+ steps (booking, itinerary setup).
 * Solid line = travelled, dashed = still ahead.
 */
export function ProgressStepper({ steps, current, label = "Progress", className }: ProgressStepperProps) {
  return (
    <nav aria-label={label} className={className}>
      <ol className={styles.list}>
        {steps.map((s, i) => {
          const state = i < current ? "done" : i === current ? "current" : "next";
          return (
            <li key={s} className={cx(styles.step, styles[state])} aria-current={state === "current" ? "step" : undefined}>
              <span className={styles.dot}>{state === "done" ? <Icon name="check" size={16} /> : i + 1}</span>
              <span className={styles.label}>
                {s}
                {state === "done" ? <span className="dg-sr-only"> (completed)</span> : null}
              </span>
              {i < steps.length - 1 ? <span className={styles.line} aria-hidden="true" /> : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

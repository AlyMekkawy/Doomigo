import type { RefObject } from "react";
import { Alert } from "@/src/components/ui";
import { formatDuration } from "@/src/lib/format";
import styles from "./new-flight-form.module.css";

export type Problem = { id: string; label: string; message: string };

/** GEN-02 · Two or more errors: one focusable list linking to each field, as the other management forms do. */
export function ErrorSummary({ problems, summaryRef }: { problems: Problem[]; summaryRef: RefObject<HTMLDivElement | null> }) {
  return (
    <div ref={summaryRef} tabIndex={-1} className={styles.summary}>
      <Alert tone="danger" title={`${problems.length} fields need attention`}>
        <ul className={styles.problemList}>
          {problems.map((p) => (
            <li key={p.id}>
              <a href={`#${p.id}`}>{p.label}: {p.message}</a>
            </li>
          ))}
        </ul>
      </Alert>
    </div>
  );
}

/** GEN-06 · The flight time from the two local times, so a time typed in the wrong zone shows at once. */
export function FlightDuration({ minutes }: { minutes: number | null }) {
  return (
    <p className={styles.duration} aria-live="polite">
      {minutes === null ? (
        "The flight time shows here once both airports and times are set."
      ) : minutes > 0 ? (
        <>
          Flight time <strong className="dg-tnum">{formatDuration(minutes)}</strong>, counting each time in its own airport&apos;s zone.
        </>
      ) : (
        "The arrival is before the departure once each airport's zone is counted."
      )}
    </p>
  );
}

const CABIN_FIELD_LABELS = {
  cabinClass: "Cabin class",
  capacity: "Seats",
  price: "Adult fare",
  freeBagCount: "Free bags",
  maxWeightKgPerBag: "Max bag weight",
} as const;

/** Summary rows for one cabin's errors; field ids follow `${field}-${key}`. */
export function cabinProblems(
  title: string,
  key: string,
  errors: Partial<Record<keyof typeof CABIN_FIELD_LABELS, string>>,
): Problem[] {
  return (Object.keys(CABIN_FIELD_LABELS) as (keyof typeof CABIN_FIELD_LABELS)[])
    .filter((field) => errors[field])
    .map((field) => ({ id: `${field}-${key}`, label: `${title}, ${CABIN_FIELD_LABELS[field].toLowerCase()}`, message: errors[field]! }));
}

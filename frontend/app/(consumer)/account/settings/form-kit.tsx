"use client";

import { useRef, useState, type MouseEvent, type RefObject } from "react";
import { Alert } from "@/src/components/ui";
import { focusFirstError } from "@/src/lib/auth";
import styles from "./settings.module.css";

export type FieldErrors<F extends string> = Partial<Record<F, string>>;

/**
 * C-17 · Field errors for one form (09-components): checked on blur; a field showing an error is
 * checked again as it changes and clears once fixed; on submit, one error moves focus to its field,
 * two or more show a summary that links to each field and takes focus.
 */
export function useFieldErrors<F extends string>(order: readonly F[]) {
  const [errors, setErrors] = useState<FieldErrors<F>>({});
  const [summary, setSummary] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);

  const listed = order.filter((field) => errors[field]);

  function set(field: F, message: string | null) {
    setErrors((current) => ({ ...current, [field]: message ?? undefined }));
  }

  /** Shows `found` (a submit's checks, or the API's field errors). Returns whether there was any. */
  function report(found: Partial<Record<F, string | null>>, form: HTMLFormElement | null): boolean {
    const next: FieldErrors<F> = {};
    for (const field of order) if (found[field]) next[field] = found[field]!;
    setErrors(next);
    const count = order.filter((field) => next[field]).length;
    setSummary(count >= 2);
    if (count >= 2) requestAnimationFrame(() => summaryRef.current?.focus());
    else if (count === 1) focusFirstError(form);
    return count > 0;
  }

  function reset() {
    setErrors({});
    setSummary(false);
  }

  return { errors, set, report, reset, listed, showSummary: summary && listed.length >= 2, summaryRef };
}

/** The 2+ errors summary: a danger Alert whose items move focus to their field. */
export function ErrorSummary({
  title,
  items,
  summaryRef,
}: {
  title: string;
  items: { id: string; message: string }[];
  summaryRef: RefObject<HTMLDivElement | null>;
}) {
  const goTo = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    event.preventDefault();
    document.getElementById(id)?.focus();
  };
  return (
    <div ref={summaryRef} tabIndex={-1} className={styles.focusTarget}>
      <Alert tone="danger" title={title}>
        <ul className={styles.summaryList}>
          {items.map((item) => (
            <li key={item.id}>
              <a href={`#${item.id}`} onClick={(e) => goTo(e, item.id)}>{item.message}</a>
            </li>
          ))}
        </ul>
      </Alert>
    </div>
  );
}

"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button, DateRangePicker, Select, TextField } from "@/src/components/ui";
import { focusFirstError } from "@/src/lib/auth";
import { STATUS_DISPLAY } from "@/src/lib/status";
import { RESERVATION_STATUSES, hasFilters, type ReservationFilters as Filters, type ReservationStatus } from "./reservations-query";
import styles from "./Reservations.module.css";

const STATUS_OPTIONS = RESERVATION_STATUSES.map((status) => ({ value: status, label: STATUS_DISPLAY.booking[status].label }));

type Draft = { arrival: string; from: string; to: string };
type DraftErrors = Partial<Record<keyof Draft, string>>;
const DRAFT_FIELDS = ["arrival", "from", "to"] as const;
const EMPTY: Draft = { arrival: "", from: "", to: "" };

const draftOf = (q: Filters): Draft => ({ arrival: q.arrival ?? "", from: q.from ?? "", to: q.to ?? "" });

// Native date inputs give "" until a whole valid date is entered, so only the order can be wrong.
function check(draft: Draft): DraftErrors {
  return draft.from && draft.to && draft.to < draft.from ? { to: "Choose a date on or after the start date." } : {};
}

export type ReservationFiltersProps = {
  /** The applied filters (the URL). */
  query: Filters;
  /** Field messages from a rejected request (GEN-02), keyed by query field. */
  serverErrors: Record<string, string>;
  /** Today in the hotel's time zone, for "Arriving today"; undefined until the hotel loads. */
  today?: () => string;
  /** The hotel didn't load, so `today` is the viewer's date. */
  todayIsLocal?: boolean;
  onApply: (next: Filters) => void;
};

/**
 * The filters of ListHotelReservationsQueryDto. Status and "Arriving today" apply at once; dates are
 * typed part by part, so they apply together with "Apply dates" (as on the audit log page).
 */
export function ReservationFilters({ query, serverErrors, today, todayIsLocal, onApply }: ReservationFiltersProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const applied = draftOf(query);
  const [synced, setSynced] = useState(applied);
  const [draft, setDraft] = useState(applied);
  const [errors, setErrors] = useState<DraftErrors>({});

  // The URL changed (a submit, Back, the sidebar link): take over the dates that changed and keep
  // what is still being typed in the others.
  const changed = DRAFT_FIELDS.filter((field) => applied[field] !== synced[field]);
  if (changed.length > 0) {
    const next = { ...draft };
    for (const field of changed) next[field] = applied[field];
    setSynced(applied);
    setDraft(next);
    // Only a failed "Apply dates" leaves errors; keep the message while the dates are still wrong.
    setErrors(Object.keys(errors).length > 0 ? check(next) : {});
  }

  const edit = (changes: Partial<Draft>) => {
    const next = { ...draft, ...changes };
    setDraft(next);
    // After a failed submit the message follows the typing; before one, nothing nags.
    if (Object.keys(errors).length > 0) setErrors(check(next));
  };

  // Every apply takes the dates in the form too, so nothing on screen is silently left out.
  const apply = (status: ReservationStatus | undefined, next: Draft) => {
    const found = check(next);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusFirstError(formRef.current);
      return;
    }
    onApply({ status, arrival: next.arrival || undefined, from: next.from || undefined, to: next.to || undefined });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    apply(query.status, draft);
  };

  const arrivingToday = () => {
    if (!today) return;
    const next = { ...draft, arrival: today() };
    setDraft(next);
    apply(query.status, next);
  };

  const clear = () => {
    setDraft(EMPTY);
    setErrors({});
    onApply({});
    // This button goes away once there is nothing to clear.
    formRef.current?.querySelector("select")?.focus();
  };

  const canClear = hasFilters(query) || DRAFT_FIELDS.some((field) => draft[field] !== "");

  return (
    <form ref={formRef} className={styles.filters} onSubmit={submit} noValidate aria-label="Filter reservations">
      <div className={styles.filterRow}>
        <Select
          label="Status"
          optional
          placeholder="All statuses"
          options={STATUS_OPTIONS}
          value={query.status ?? ""}
          error={serverErrors.status}
          onChange={(e) => apply((e.target.value || undefined) as ReservationStatus | undefined, draft)}
        />
        <TextField
          label="Arriving on"
          type="date"
          optional
          value={draft.arrival}
          error={errors.arrival ?? serverErrors.checkInDate}
          onChange={(e) => edit({ arrival: e.target.value })}
        />
        <div className={styles.rangeCell}>
          <DateRangePicker
            legend="Staying between"
            startLabel="From"
            endLabel="To"
            allowPast
            startOptional
            endOptional
            value={{ start: draft.from, end: draft.to }}
            errors={{ start: errors.from ?? serverErrors.from, end: errors.to ?? serverErrors.to }}
            onChange={(range) => edit({ from: range.start, to: range.end })}
          />
        </div>
      </div>
      <div className={styles.filterActions}>
        <Button type="submit" variant="secondary" size="sm">Apply dates</Button>
        <Button variant="ghost" size="sm" iconStart="calendar" onClick={arrivingToday} disabled={!today} aria-describedby={todayIsLocal ? "today-local" : undefined}>Arriving today</Button>
        {todayIsLocal ? <span id="today-local" className={styles.cellMeta}>Using your date: the hotel&apos;s time zone didn&apos;t load.</span> : null}
        {canClear ? <Button variant="ghost" size="sm" onClick={clear}>Clear filters</Button> : null}
      </div>
    </form>
  );
}

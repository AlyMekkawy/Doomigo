"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button, DateRangePicker, Select } from "@/src/components/ui";
import { STATUS_DISPLAY } from "@/src/lib/status";
import {
  BOOKING_STATUSES,
  hasBookingFilters,
  validateDateFilter,
  type DateFilterErrors,
} from "../domain/admin-booking.rules";
import type { BookingStatus, ListAdminBookingsQuery } from "../domain/admin-booking.types";
import styles from "./admin-bookings-view.module.css";

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  ...BOOKING_STATUSES.map((s) => ({ value: s, label: STATUS_DISPLAY.booking[s].label })),
];

export type AdminBookingsFiltersProps = {
  /** The applied query. */
  query: ListAdminBookingsQuery;
  /** Field messages from a rejected request (GEN-02), keyed by the API's field names. */
  serverErrors: Record<string, string>;
  onApply: (next: ListAdminBookingsQuery) => void;
};

/**
 * Filters matching ListAdminBookingsQueryDto. The status applies at once; the two dates are typed step by
 * step, so they apply together with "Apply dates".
 */
export function AdminBookingsFilters({ query, serverErrors, onApply }: AdminBookingsFiltersProps) {
  const applied = { start: query.from ?? "", end: query.to ?? "" };
  const [synced, setSynced] = useState(applied);
  const [dates, setDates] = useState(applied);
  const [errors, setErrors] = useState<DateFilterErrors>({});
  const ref = useRef<HTMLDivElement>(null);

  // The applied dates changed (Back, Clear filters): show them.
  if (applied.start !== synced.start || applied.end !== synced.end) {
    setSynced(applied);
    setDates(applied);
    setErrors({});
  }

  function applyDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validateDateFilter(dates);
    setErrors(found);
    if (found.start || found.end) {
      const form = event.currentTarget;
      requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    onApply({ ...query, from: dates.start || undefined, to: dates.end || undefined, page: 1 });
  }

  const shownErrors = {
    start: errors.start ?? serverErrors.from,
    end: errors.end ?? serverErrors.to,
  };
  const datesChanged = dates.start !== applied.start || dates.end !== applied.end;

  return (
    <div ref={ref} className={styles.filters}>
      <Select
        label="Status"
        optional
        className={styles.statusFilter}
        options={STATUS_OPTIONS}
        value={query.status ?? ""}
        onChange={(e) => onApply({ ...query, status: (e.target.value || undefined) as BookingStatus | undefined, page: 1 })}
      />
      <form className={styles.dateForm} onSubmit={applyDates} noValidate>
        <DateRangePicker
          legend="Booked between (UTC)"
          startLabel="From"
          endLabel="To"
          value={dates}
          onChange={(next) => {
            setDates(next);
            if (errors.start || errors.end) setErrors(validateDateFilter(next));
          }}
          allowPast
          endOptional
          errors={shownErrors}
          className={styles.datePicker}
        />
        <Button type="submit" variant="secondary" disabled={!datesChanged}>
          Apply dates
        </Button>
      </form>
      {hasBookingFilters(query) ? (
        <Button
          variant="ghost"
          onClick={() => {
            onApply({ page: 1, limit: query.limit, type: query.type });
            // This button disappears once nothing is left to clear.
            ref.current?.querySelector("select")?.focus();
          }}
        >
          Clear filters
        </Button>
      ) : null}
    </div>
  );
}

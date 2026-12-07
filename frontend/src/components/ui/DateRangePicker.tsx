"use client";

import { TextField } from "./Field";
import styles from "./DateRangePicker.module.css";

export type DateRange = { start: string; end: string };

export type DateRangePickerProps = {
  /** Group label read before both dates, e.g. "Travel dates". */
  legend: string;
  startLabel?: string;
  endLabel?: string;
  /** Dates as "YYYY-MM-DD" ("" when empty). */
  value: DateRange;
  onChange: (value: DateRange) => void;
  /** One date only (one-way flights): the end field is hidden and stays "". */
  single?: boolean;
  /** The start date may be left empty (a filter with an open start). */
  startOptional?: boolean;
  /** The end date may be left empty (round trip toggled off, open range). */
  endOptional?: boolean;
  /** Allow dates before today (analytics, history). Off by default: travel can't start in the past. */
  allowPast?: boolean;
  /** Latest allowed date, "YYYY-MM-DD". */
  max?: string;
  errors?: { start?: string; end?: string };
  className?: string;
};

/** Today in the viewer's calendar, as "YYYY-MM-DD" (en-CA formats dates that way). */
const today = () => new Date().toLocaleDateString("en-CA");

/**
 * F-04 · Start and end dates with "prevent first" rules (09-components): no past dates unless
 * allowed, and the end can't be before the start. Native date inputs: keyboard, screen reader
 * and phone date wheels come from the platform.
 */
export function DateRangePicker({
  legend, startLabel = "Start date", endLabel = "End date", value, onChange,
  single, startOptional, endOptional, allowPast, max, errors = {}, className,
}: DateRangePickerProps) {
  const min = allowPast ? undefined : today();

  return (
    <fieldset className={[styles.group, className].filter(Boolean).join(" ")}>
      <legend className={styles.legend}>{legend}</legend>
      <div className={single ? undefined : styles.pair}>
        <TextField
          label={startLabel}
          type="date"
          optional={startOptional}
          min={min}
          max={max}
          value={value.start}
          error={errors.start}
          onChange={(e) => {
            const start = e.target.value;
            // Moving the start past the end clears the end instead of leaving an impossible range.
            onChange({ start, end: value.end && start && value.end < start ? "" : value.end });
          }}
        />
        {single ? null : (
          <TextField
            label={endLabel}
            type="date"
            optional={endOptional}
            min={value.start || min}
            max={max}
            value={value.end}
            error={errors.end}
            onChange={(e) => onChange({ start: value.start, end: e.target.value })}
          />
        )}
      </div>
    </fieldset>
  );
}

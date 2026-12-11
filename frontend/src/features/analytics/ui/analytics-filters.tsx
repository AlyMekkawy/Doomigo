"use client";

import { useId, useState, type FormEvent } from "react";
import { Button, Card, Combobox, DateRangePicker, Icon, Select } from "@/src/components/ui";
import { api } from "@/src/lib/api";
import { STATUS_DISPLAY } from "@/src/lib/status";
import { validateDateFilter, type DateFilterErrors } from "../../admin-bookings/domain/admin-booking.rules";
import { ANALYTICS_STATUSES, hasAnalyticsFilters, type AnalyticsProviderType, type AnalyticsQuery } from "../domain/analytics.rules";
import styles from "./analytics-view.module.css";

type ProviderOption = { id: string; name: string };
type ProvidersDto = { items: Array<{ id: string; name: string; type: "airline" | "hotel"; isActive: boolean }> };

const TYPE_OPTIONS = [
  { value: "", label: "Airlines and hotels" },
  { value: "AIRLINE", label: "Airlines" },
  { value: "HOTEL", label: "Hotels" },
];
const STATUS_OPTIONS = [
  { value: "", label: "Any status" },
  ...ANALYTICS_STATUSES.map((s) => ({ value: s, label: STATUS_DISPLAY.booking[s].label })),
];

export type AnalyticsFiltersProps = {
  query: AnalyticsQuery;
  /** The provider in the URL, named from the results when they include it. */
  chosenProvider: ProviderOption | null;
  /** Today in Cairo, "YYYY-MM-DD", from the server page (so render stays pure and server/browser agree). */
  today: string;
  onApply: (next: AnalyticsQuery) => void;
};

/**
 * Filters matching AdminAnalyticsQueryDto, on one row as in the comp. Selects and the provider apply
 * at once; the two dates are typed step by step, so they apply together with "Apply dates".
 * Phones fold the row behind a "Filters" button.
 */
export function AnalyticsFilters({ query, chosenProvider, today, onApply }: AnalyticsFiltersProps) {
  const applied = { start: query.from ?? "", end: query.to ?? "" };
  const [synced, setSynced] = useState({ ...applied, providerId: query.providerId });
  const [dates, setDates] = useState(applied);
  const [errors, setErrors] = useState<DateFilterErrors>({});
  const [provider, setProvider] = useState(chosenProvider);
  const [open, setOpen] = useState(false);
  const bodyId = useId();

  // The applied filters changed (Back, Clear filters): show them.
  if (applied.start !== synced.start || applied.end !== synced.end || query.providerId !== synced.providerId) {
    setSynced({ ...applied, providerId: query.providerId });
    setDates(applied);
    setErrors({});
    setProvider(chosenProvider);
  }

  const check = (d: typeof dates): DateFilterErrors => {
    const found = validateDateFilter(d);
    // Nothing is paid or booked in the future, so a future start can only show an empty page.
    if (!found.start && d.start > today) found.start = "Choose a start date on or before today.";
    return found;
  };

  function applyDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = check(dates);
    setErrors(found);
    if (found.start || found.end) {
      const form = event.currentTarget;
      requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    onApply({ ...query, from: dates.start || undefined, to: dates.end || undefined, page: 1 });
  }

  // Every provider, active or not: a deactivated one still has history in the period.
  const searchProviders = (q: string) =>
    api<ProvidersDto>("/admin/providers", { query: { q: q.trim(), type: query.type?.toLowerCase(), limit: 100 } }).then((r) =>
      r.items.map((p) => ({ id: p.id, name: p.isActive ? p.name : `${p.name} (inactive)` })),
    );

  const datesChanged = dates.start !== applied.start || dates.end !== applied.end;
  const active = [query.type, query.status, query.providerId].filter(Boolean).length;

  return (
    <Card as="section" aria-label="Filters" className={styles.filters}>
      <button type="button" className={styles.filtersToggle} aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
        <Icon name="filters" size={20} />
        Filters{active ? ` · ${active} on` : ""}
        <Icon name="chevronDown" size={20} className={open ? styles.chevronOpen : undefined} />
      </button>
      <div id={bodyId} className={open ? `${styles.filterBody} ${styles.filterBodyOpen}` : styles.filterBody}>
        <form className={styles.dateForm} onSubmit={applyDates} noValidate>
          <DateRangePicker
            legend="Period"
            startLabel="From"
            endLabel="To"
            value={dates}
            onChange={(next) => {
              setDates(next);
              if (errors.start || errors.end) setErrors(check(next));
            }}
            allowPast
            max={today}
            errors={errors}
            className={styles.datePicker}
          />
          <Button type="submit" variant="secondary" disabled={!datesChanged}>
            Apply dates
          </Button>
        </form>
        <Select
          label="Provider type"
          className={styles.filterField}
          options={TYPE_OPTIONS}
          value={query.type ?? ""}
          // A provider of the other type would match nothing, so a type change drops it.
          onChange={(e) => onApply({ ...query, type: (e.target.value || undefined) as AnalyticsProviderType | undefined, providerId: undefined, page: 1 })}
        />
        <Select
          label="Booking status"
          className={styles.filterField}
          options={STATUS_OPTIONS}
          value={query.status ?? ""}
          onChange={(e) => onApply({ ...query, status: (e.target.value || undefined) as AnalyticsQuery["status"], page: 1 })}
        />
        <Combobox<ProviderOption>
          label="Provider"
          name="provider"
          placeholder="All providers"
          className={styles.filterField}
          value={provider}
          onChange={(next) => {
            setProvider(next);
            if (next) onApply({ ...query, providerId: next.id, page: 1 });
          }}
          // Typing clears the pick; leaving the field empty removes the provider filter.
          onBlur={() => {
            if (!provider && query.providerId) onApply({ ...query, providerId: undefined, page: 1 });
          }}
          search={searchProviders}
          optionKey={(p) => p.id}
          optionLabel={(p) => p.name}
        />
        {/* Its slot is always kept, so the fields don't shrink when it appears; hidden, it is out of the Tab order. */}
        <Button
          variant="ghost"
          className={hasAnalyticsFilters(query) ? styles.clear : `${styles.clear} ${styles.clearHidden}`}
          onClick={() => onApply({ from: query.from, to: query.to, page: 1 })}
        >
          Clear filters
        </Button>
      </div>
    </Card>
  );
}

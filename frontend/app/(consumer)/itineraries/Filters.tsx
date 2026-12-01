"use client";

import { FilterGroup } from "@/src/components/layouts";
import { CityPicker, CountrySelect, Select, type City, type SelectOption } from "@/src/components/ui";
import { daysLabel, MAX_DAYS, type ItineraryQuery } from "./itinerary-query";
import styles from "./itineraries.module.css";

export type FilterErrors = Partial<Record<"minDays" | "maxDays" | "countryId" | "cityId", string>>;

export type FiltersProps = {
  query: ItineraryQuery;
  /** The city shown in the City field (null: none). */
  city: City | null;
  /** Changes when the URL's city changes from outside the field, so the field drops its old text. */
  cityKey: number;
  errors: FilterErrors;
  onCountry: (countryId: string | undefined) => void;
  onCity: (city: City | null) => void;
  onDays: (patch: Pick<ItineraryQuery, "minDays" | "maxDays">) => void;
};

/** "Any" plus 1 to 60 days; `blocked` days are disabled, so the range can't be reversed. */
const dayOptions = (blocked: (n: number) => boolean): SelectOption[] =>
  Array.from({ length: MAX_DAYS }, (_, i) => i + 1).map((n) => ({ value: String(n), label: daysLabel(n), disabled: blocked(n) }));

const toDays = (value: string) => (value ? Number(value) : undefined);

/**
 * C-06 · The filters (A3). SearchLayout renders them twice, in the desktop rail and in the phone
 * sheet, so nothing here has a fixed id and both copies follow the URL.
 * Destination: a country, then a city in that country. Trip length: at least and at most.
 */
export function Filters({ query, city, cityKey, errors, onCountry, onCity, onDays }: FiltersProps) {
  const { minDays, maxDays } = query;
  return (
    <>
      <FilterGroup legend="Destination">
        <div className={styles.filterFields}>
          <CountrySelect
            label="Country"
            placeholder="Any country"
            required={false}
            value={query.countryId ?? ""}
            error={errors.countryId}
            onChange={(e) => onCountry(e.target.value || undefined)}
          />
          {/* Combobox has no "not required" switch other than `optional`. */}
          <CityPicker
            key={cityKey}
            label="City"
            optional
            countryCode={query.countryId}
            value={city}
            error={errors.cityId}
            onChange={onCity}
          />
        </div>
      </FilterGroup>
      <FilterGroup legend="Trip length">
        <div className={styles.daysRow}>
          <Select
            label="At least"
            placeholder="Any"
            required={false}
            options={dayOptions((n) => maxDays !== undefined && n > maxDays)}
            value={minDays === undefined ? "" : String(minDays)}
            error={errors.minDays}
            onChange={(e) => onDays({ minDays: toDays(e.target.value), maxDays })}
          />
          <Select
            label="At most"
            placeholder="Any"
            required={false}
            options={dayOptions((n) => minDays !== undefined && n < minDays)}
            value={maxDays === undefined ? "" : String(maxDays)}
            error={errors.maxDays}
            onChange={(e) => onDays({ minDays, maxDays: toDays(e.target.value) })}
          />
        </div>
      </FilterGroup>
    </>
  );
}

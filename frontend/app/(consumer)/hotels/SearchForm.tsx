"use client";

import { useRef, useState, type FocusEvent, type FormEvent, type MouseEvent } from "react";
import { Alert, Button, CityPicker, CountrySelect, DateRangePicker, NumberStepper, SegmentedControl, type City } from "@/src/components/ui";
import { focusFirstError } from "@/src/lib/auth";
import { DEFAULT_GUESTS, DEFAULT_ROOMS, MAX_GUESTS, MAX_ROOMS, today, toInt, type HotelQuery } from "./hotel-query";
import styles from "./hotels.module.css";

type Mode = "city" | "country";
export type FormField = "location" | "checkInDate" | "checkOutDate";
/** undefined: not checked yet (a server error may show) · null: checked and fine · string: the message. */
type Checked = Partial<Record<FormField, string | null>>;

const FIELD_ORDER: FormField[] = ["location", "checkInDate", "checkOutDate"];
const CITY_ID = "hotel-city";
const COUNTRY_ID = "hotel-country";
/** The stay dates group; its first input is check-in, its second check-out. */
export const DATES_ID = "hotel-dates";

// Messages say what to do (01-brand-voice).
const checkCheckIn = (date: string) => (!date ? "Choose a check-in date" : date < today() ? "Choose today or a later date" : null);
const checkCheckOut = (checkIn: string, checkOut: string) =>
  !checkOut ? "Choose a check-out date" : checkIn && checkOut <= checkIn ? "Choose a check-out date after check-in" : null;

type FormState = {
  mode: Mode;
  city: City | null;
  countryCode: string;
  dates: { start: string; end: string };
  guests: number;
  rooms: number;
};

/**
 * The URL's city for the field. The server's match when it is that id and has a name; otherwise the
 * id itself, so a URL with a cityId never shows an empty field.
 */
function urlCity(cityId: string | undefined, initialCity: City | null): City | null {
  if (!cityId) return null;
  if (initialCity && initialCity.id === cityId.toLowerCase() && initialCity.name.trim()) return initialCity;
  return { id: cityId, name: cityId, countryCode: "" };
}

/** The form as the URL describes it. */
function fromUrl(query: HotelQuery, initialCity: City | null): FormState {
  const guests = Math.min(MAX_GUESTS, Math.max(1, toInt(query.guests, DEFAULT_GUESTS)));
  return {
    mode: query.countryCode && !query.cityId ? "country" : "city",
    city: urlCity(query.cityId, initialCity),
    countryCode: query.countryCode ?? "",
    dates: { start: query.checkInDate ?? "", end: query.checkOutDate ?? "" },
    guests,
    rooms: Math.min(MAX_ROOMS, guests, Math.max(1, toInt(query.rooms, DEFAULT_ROOMS))),
  };
}

const urlKey = (query: HotelQuery, initialCity: City | null) =>
  [query.cityId, query.countryCode, query.checkInDate, query.checkOutDate, query.guests, query.rooms, initialCity?.id].join("|");

export type SearchFormProps = {
  query: HotelQuery;
  /** The prefilled city's name, looked up by the server page (null: not found, or no cityId). */
  initialCity: City | null;
  /** Field errors the API returned for this URL (a hand-edited link). */
  serverErrors: Partial<Record<FormField, string>>;
  /** The new search: location, dates, guests and rooms. */
  onSearch: (search: HotelQuery) => void;
};

/**
 * C-04 · The editable search summary (A3): exactly one of city or country, stay dates, guests and
 * rooms. The steppers keep guests 1–36 and rooms 1 to min(9, guests), so those can't be wrong, and
 * only the chosen location type is sent, so "both" or "neither" can't happen.
 */
export function SearchForm({ query, initialCity, serverErrors, onSearch }: SearchFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState(() => fromUrl(query, initialCity));
  const [checked, setChecked] = useState<Checked>({});
  const [summary, setSummary] = useState(false);
  const [synced, setSynced] = useState(() => urlKey(query, initialCity));
  // Follow the URL (Back, Forward, a planner link) without remounting, so focus stays on Search.
  if (synced !== urlKey(query, initialCity)) {
    setSynced(urlKey(query, initialCity));
    setForm(fromUrl(query, initialCity));
    setChecked({});
    setSummary(false);
  }

  const checkLocation = (f: FormState) =>
    f.mode === "city" ? (f.city ? null : "Choose a city from the list") : f.countryCode ? null : "Choose a country";

  const errorOf = (field: FormField) => (checked[field] === undefined ? serverErrors[field] : checked[field] ?? undefined);
  const listed = FIELD_ORDER.filter((f) => errorOf(f));

  /** Applies a change; a field that shows an error is re-checked at once (09-components). */
  function update(patch: Partial<FormState>) {
    const next = { ...form, ...patch };
    setForm(next);
    const recheck: Checked = {};
    if (errorOf("location")) recheck.location = checkLocation(next);
    if (errorOf("checkInDate")) recheck.checkInDate = checkCheckIn(next.dates.start);
    if (errorOf("checkOutDate")) recheck.checkOutDate = checkCheckOut(next.dates.start, next.dates.end);
    if (Object.keys(recheck).length) setChecked((c) => ({ ...c, ...recheck }));
  }

  function focusField(field: FormField) {
    if (field === "location") document.getElementById(form.mode === "city" ? CITY_ID : COUNTRY_ID)?.focus();
    else document.querySelectorAll<HTMLInputElement>(`#${DATES_ID} input`)[field === "checkInDate" ? 0 : 1]?.focus();
  }

  function goToField(event: MouseEvent<HTMLAnchorElement>, field: FormField) {
    event.preventDefault();
    focusField(field);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found: Checked = {
      location: checkLocation(form),
      checkInDate: checkCheckIn(form.dates.start),
      checkOutDate: checkCheckOut(form.dates.start, form.dates.end),
    };
    setChecked(found);
    const count = FIELD_ORDER.filter((f) => found[f]).length;
    setSummary(count >= 2);
    if (count >= 2) return void requestAnimationFrame(() => summaryRef.current?.focus());
    if (count === 1) return focusFirstError(formRef.current);
    // Nothing wrong here: let the server's verdict on this search show (the same URL again would keep the old checks).
    setChecked({});
    onSearch({
      cityId: form.mode === "city" ? form.city?.id : undefined,
      countryCode: form.mode === "country" ? form.countryCode : undefined,
      checkInDate: form.dates.start,
      checkOutDate: form.dates.end,
      guests: String(form.guests),
      rooms: String(form.rooms),
    });
  }

  const leftGroup = (event: FocusEvent<HTMLElement>) => !event.currentTarget.contains(event.relatedTarget as Node | null);
  const linkTarget = (field: FormField) => (field !== "location" ? DATES_ID : form.mode === "city" ? CITY_ID : COUNTRY_ID);

  return (
    <form ref={formRef} className={styles.form} noValidate onSubmit={submit} aria-label="Hotel search">
      {summary && listed.length >= 2 ? (
        <div ref={summaryRef} tabIndex={-1} className={styles.errorSummary}>
          <Alert tone="danger" title="Fix these to search">
            <ul className={styles.summaryList}>
              {listed.map((field) => (
                <li key={field}>
                  <a href={`#${linkTarget(field)}`} onClick={(e) => goToField(e, field)}>{errorOf(field)}</a>
                </li>
              ))}
            </ul>
          </Alert>
        </div>
      ) : null}

      {/* One grid: the City/Country switch on its own line, then every field's label on one line and
          every control on the next (labels first, so an error under one field moves nothing else). */}
      <div className={styles.fields}>
        <SegmentedControl<Mode>
          legend="Search by"
          className={styles.mode}
          options={[
            { value: "city", label: "City" },
            { value: "country", label: "Country" },
          ]}
          value={form.mode}
          onChange={(mode) => update({ mode })}
        />
        <div className={styles.location}>
          {form.mode === "city" ? (
            <CityPicker
              id={CITY_ID}
              label="City"
              value={form.city}
              error={errorOf("location")}
              onChange={(city) => update({ city })}
              onBlur={() => setChecked((c) => ({ ...c, location: checkLocation(form) }))}
            />
          ) : (
            <CountrySelect
              id={COUNTRY_ID}
              label="Country"
              value={form.countryCode}
              error={errorOf("location")}
              onChange={(e) => update({ countryCode: e.target.value })}
              onBlur={() => setChecked((c) => ({ ...c, location: checkLocation(form) }))}
            />
          )}
        </div>

        <div
          id={DATES_ID}
          className={styles.dates}
          onBlur={(e) => {
            if (!leftGroup(e)) return;
            setChecked((c) => ({ ...c, checkInDate: checkCheckIn(form.dates.start), checkOutDate: checkCheckOut(form.dates.start, form.dates.end) }));
          }}
        >
          <DateRangePicker
            className={styles.dateRange}
            legend="Stay dates"
            startLabel="Check-in"
            endLabel="Check-out"
            value={form.dates}
            onChange={(dates) => update({ dates })}
            errors={{ start: errorOf("checkInDate"), end: errorOf("checkOutDate") }}
          />
        </div>

        <div className={styles.people}>
          <NumberStepper
            className={styles.stepper}
            label="Guests"
            value={form.guests}
            min={1}
            max={MAX_GUESTS}
            // Rooms can never exceed guests.
            onChange={(guests) => update({ guests, rooms: Math.min(form.rooms, guests) })}
          />
          <NumberStepper className={styles.stepper} label="Rooms" value={form.rooms} min={1} max={Math.min(MAX_ROOMS, form.guests)} onChange={(rooms) => update({ rooms })} />
        </div>

        <div className={styles.submit}>
          <Button type="submit" variant="primary" iconStart="search">Search hotels</Button>
        </div>
      </div>
    </form>
  );
}

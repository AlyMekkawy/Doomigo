"use client";

import { useEffect, useRef, useState, type FocusEvent, type FormEvent, type MouseEvent } from "react";
import { Alert, Button, Dialog, IconButton, RadioGroup, Select, TextField, type SelectOption } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { focusFirstError } from "@/src/lib/auth";
import styles from "./trips.module.css";

/** One item of GET /api/countries. */
export type Country = { code: string; name: string };

/** A session that ended: api() already redirects SESSION_EXPIRED; UNAUTHENTICATED (both cookies gone) needs it here. */
export const signedOut = (err: unknown) => err instanceof ApiError && (err.code === "SESSION_EXPIRED" || err.code === "UNAUTHENTICATED");
export function goToSignIn(err: unknown) {
  if (!(err instanceof ApiError && err.code === "UNAUTHENTICATED")) return;
  // A full load on purpose, as api() does: it drops client state that belonged to the ended session.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`/sign-in?reason=expired&next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
}

// The backend's limits (business.constants.ts: MAX_ITINERARY_TITLE_LENGTH, MAX_ITINERARY_COUNTRIES).
const MAX_TITLE = 100;
const MAX_COUNTRIES = 20;

const FORM_ID = "new-trip-form";

type FieldName = "title" | "countryIds" | "startDate";
type Errors = Partial<Record<FieldName, string>>;

const FIELD_ORDER: FieldName[] = ["title", "countryIds", "startDate"];
/** Where each field's error summary link goes: the title input, the first country select, the date input. */
const FIELD_IDS: Record<FieldName, string> = { title: "trip-title", countryIds: "trip-countries", startDate: "trip-start" };

/** Today as YYYY-MM-DD in the visitor's zone, like DateRangePicker: a trip can't start in the past. */
const today = () => new Date().toLocaleDateString("en-CA");

// Messages say what to do (01-brand-voice).
const checkTitle = (title: string) => {
  const trimmed = title.trim();
  if (!trimmed) return "Add a title, like “Cairo and Luxor in March”";
  if (trimmed.length > MAX_TITLE) return `Shorten the title to ${MAX_TITLE} characters or fewer`;
  return undefined;
};
const checkCountries = (codes: string[]) => (codes.length ? undefined : "Choose at least one country");
const checkStartDate = (date: string) => {
  if (!date) return "Choose the day the itinerary starts";
  if (date < today()) return "Choose today or a later day";
  return undefined;
};

/** The first country select keeps a fixed id for the error summary; added rows get their own. */
const countryFieldId = (key: number) => (key === 0 ? FIELD_IDS.countryIds : `trip-country-${key}`);

type Row = { key: number; code: string };

export type NewTripDialogProps = {
  open: boolean;
  onClose: () => void;
  /** The itinerary was saved. `stillPrivate`: Public was chosen, but publishing it failed. */
  onCreated: (id: string, title: string, stillPrivate: boolean) => void;
  /** null while loading. */
  countries: Country[] | null;
  countriesFailed: boolean;
  onRetryCountries: () => void;
};

/**
 * C-11 · "New itinerary" (ITN-01): title, countries and start date → POST /api/itineraries, then back to the
 * list (the planner, W-01, isn't built yet). The country picker is one shared <Select> per country, fed by the page's single
 * /countries request; a country chosen in one row is disabled in the others, so none repeats.
 */
export function NewTripDialog({ open, onClose, onCreated, countries, countriesFailed, onRetryCountries }: NewTripDialogProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const nextKey = useRef(1);
  const [title, setTitle] = useState("");
  const [rows, setRows] = useState<Row[]>([{ key: 0, code: "" }]);
  const [startDate, setStartDate] = useState("");
  const [visibility, setVisibility] = useState<"PRIVATE" | "PUBLIC">("PRIVATE");
  const [errors, setErrors] = useState<Errors>({});
  const [summary, setSummary] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // What the server last rejected, per field: leaving an unchanged field keeps the server's message.
  const rejected = useRef<Partial<Record<FieldName, string>>>({});

  // The dialog focuses its first control, the × button; start on the title instead.
  useEffect(() => {
    if (open) requestAnimationFrame(() => document.getElementById(FIELD_IDS.title)?.focus());
  }, [open]);

  const codesOf = (list: Row[]) => list.map((r) => r.code).filter(Boolean);

  // Closing keeps what was typed (a stray Esc or backdrop click loses nothing); only the messages go.
  function close() {
    if (busy) return;
    setErrors({});
    setSummary(false);
    setFormError(undefined);
    onClose();
  }

  /** Shows these errors: a linked summary for two or more, otherwise focus on the field. Returns whether there were any. */
  function showErrors(found: Errors): boolean {
    setErrors(found);
    const count = FIELD_ORDER.filter((f) => found[f]).length;
    setSummary(count >= 2);
    if (count >= 2) requestAnimationFrame(() => summaryRef.current?.focus());
    else if (count === 1) focusFirstError(formRef.current);
    return count > 0;
  }

  function goToField(event: MouseEvent<HTMLAnchorElement>, field: FieldName) {
    event.preventDefault();
    const target = document.getElementById(FIELD_IDS[field]);
    const control = target?.matches("input, select, textarea") ? target : target?.querySelector<HTMLElement>("input, select, textarea");
    control?.focus();
  }

  // Validate on blur; once a field shows an error, re-check it on every change (09-components).
  function changeTitle(value: string) {
    setTitle(value);
    if (errors.title) setErrors((e) => ({ ...e, title: checkTitle(value) }));
  }

  function changeRow(key: number, code: string) {
    const next = rows.map((r) => (r.key === key ? { ...r, code } : r));
    setRows(next);
    if (errors.countryIds) setErrors((e) => ({ ...e, countryIds: checkCountries(codesOf(next)) }));
  }

  function addRow() {
    const key = nextKey.current++;
    setRows((list) => [...list, { key, code: "" }]);
    requestAnimationFrame(() => document.getElementById(countryFieldId(key))?.focus());
  }

  function removeRow(key: number) {
    const index = rows.findIndex((r) => r.key === key);
    const next = rows.filter((r) => r.key !== key);
    setRows(next);
    if (errors.countryIds) setErrors((e) => ({ ...e, countryIds: checkCountries(codesOf(next)) }));
    // The removed button is gone: move focus to the row above it.
    const above = next[Math.max(0, index - 1)];
    requestAnimationFrame(() => document.getElementById(countryFieldId(above.key))?.focus());
  }

  function changeStartDate(value: string) {
    setStartDate(value);
    if (errors.startDate) setErrors((e) => ({ ...e, startDate: checkStartDate(value) }));
  }

  /** Validate on blur, unless the server rejected this exact value: its message is the more precise one. */
  function blurCheck(field: FieldName, value: string, message: string | undefined) {
    if (rejected.current[field] !== undefined && rejected.current[field] === value) return;
    setErrors((e) => ({ ...e, [field]: message }));
  }

  /** Blur of a group only counts when focus leaves the whole group (not moving between its controls). */
  const leftGroup = (event: FocusEvent<HTMLElement>) => !event.currentTarget.contains(event.relatedTarget as Node | null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const countryIds = codesOf(rows);
    setFormError(undefined);
    // Without the country list no country can be chosen: say why, instead of asking for one.
    const countriesMissing = countries ? undefined : checkCountries(countryIds) === undefined ? undefined : "missing";
    if (showErrors({ title: checkTitle(title), countryIds: countriesMissing ? undefined : checkCountries(countryIds), startDate: checkStartDate(startDate) })) return;
    if (countriesMissing) {
      setFormError(countriesFailed ? "The country list didn't load. Choose Try again above, then create the itinerary." : "The country list is still loading. Try again in a moment.");
      if (countriesFailed) requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>("fieldset button")?.focus());
      return;
    }

    setBusy(true);
    try {
      const trip = await api<{ id: string }>("/itineraries", { body: { title: title.trim(), countryIds, startDate } });
      // ITN-20: creating takes no visibility, so a public one is published right after (PATCH).
      const stillPrivate = visibility === "PUBLIC" && (await api(`/itineraries/${trip.id}`, { method: "PATCH", body: { visibility: "PUBLIC" } }).then(() => false, () => true));
      setBusy(false);
      // A fresh form for the next trip.
      setTitle("");
      setRows([{ key: 0, code: "" }]);
      setStartDate("");
      setVisibility("PRIVATE");
      setErrors({});
      setSummary(false);
      rejected.current = {};
      onCreated(trip.id, title.trim(), stillPrivate);
    } catch (err) {
      setBusy(false);
      if (signedOut(err)) return goToSignIn(err);
      if (err instanceof ApiError && err.code === "VALIDATION_FAILED") {
        const server = fieldErrors(err);
        const country = server.countryIds ?? Object.entries(server).find(([key]) => key.startsWith("countryIds"))?.[1];
        rejected.current = {
          ...(server.title && { title }),
          ...(country && { countryIds: countryIds.join(",") }),
          ...(server.startDate && { startDate }),
        };
        // In this form's own words (09-components): the server's messages name codes and fields, not next steps.
        const chosen = countryIds.map((code) => countries?.find((c) => c.code === code)?.name ?? code).join(", ");
        const mapped = {
          title: server.title && (checkTitle(title) ?? "Change the title and try again"),
          countryIds: country && `We can't plan trips to ${chosen} right now. Choose another country.`,
          startDate: server.startDate && (checkStartDate(startDate) ?? "Choose today or a later day"),
        };
        if (showErrors(mapped)) return;
      }
      setFormError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    }
  }

  const listed = FIELD_ORDER.filter((f) => errors[f]);
  // The summary belongs to one submit: once fixed below two, it stays away until the next submit.
  if (summary && listed.length < 2) setSummary(false);
  const optionsFor = (key: number): SelectOption[] =>
    (countries ?? []).map((c) => ({ value: c.code, label: c.name, disabled: rows.some((r) => r.key !== key && r.code === c.code) }));
  const countryPlaceholder = countriesFailed ? "Couldn't load countries" : countries ? "Choose a country" : "Loading countries…";

  return (
    <Dialog
      open={open}
      onClose={close}
      dismissible={!busy}
      title="New itinerary"
      description="Name it and choose where you're going. You can add days and change everything later."
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
          <Button variant="primary" type="submit" form={FORM_ID} loading={busy} loadingLabel="Creating…">Create itinerary</Button>
        </>
      }
    >
      {/* Rendered only while open: nothing hidden in the server HTML, and "today" is read in the browser. */}
      {open ? (
        <form id={FORM_ID} ref={formRef} className={styles.form} noValidate onSubmit={submit}>
          {formError ? <Alert tone="danger" title="We couldn't create the itinerary">{formError}</Alert> : null}

          {summary && listed.length >= 2 ? (
            <div ref={summaryRef} tabIndex={-1} className={styles.summary}>
              <Alert tone="danger" title="Fix these to create the itinerary">
                <ul className={styles.summaryList}>
                  {listed.map((field) => (
                    <li key={field}>
                      <a href={`#${FIELD_IDS[field]}`} onClick={(e) => goToField(e, field)}>{errors[field]}</a>
                    </li>
                  ))}
                </ul>
              </Alert>
            </div>
          ) : null}

          <TextField
            id={FIELD_IDS.title}
            label="Title"
            hint={`up to ${MAX_TITLE} characters`}
            maxLength={MAX_TITLE}
            autoComplete="off"
            value={title}
            error={errors.title}
            onChange={(e) => changeTitle(e.target.value)}
            onBlur={() => blurCheck("title", title, checkTitle(title))}
          />

          <fieldset
            className={styles.countries}
            onBlur={(e) => { if (leftGroup(e) && countries) blurCheck("countryIds", codesOf(rows).join(","), checkCountries(codesOf(rows))); }}
          >
            {/* One visible label per control: the group name is for screen readers only. */}
            <legend className="dg-sr-only">Countries</legend>
            {countriesFailed ? (
              <Alert tone="danger" title="We couldn't load the country list" action={<Button onClick={onRetryCountries}>Try again</Button>} />
            ) : null}
            {rows.map((row, index) => {
              const name = countries?.find((c) => c.code === row.code)?.name;
              return (
                <div key={row.key} className={styles.countryRow}>
                  <Select
                    id={countryFieldId(row.key)}
                    label={rows.length === 1 ? "Country" : `Country ${index + 1}`}
                    optional={index > 0}
                    options={optionsFor(row.key)}
                    placeholder={countryPlaceholder}
                    disabled={!countries}
                    value={row.code}
                    error={index === 0 ? errors.countryIds : undefined}
                    onChange={(e) => changeRow(row.key, e.target.value)}
                  />
                  {index > 0 ? (
                    <IconButton icon="close" label={`Remove ${name ?? `country ${index + 1}`}`} onClick={() => removeRow(row.key)} />
                  ) : null}
                </div>
              );
            })}
            <Button
              variant="ghost"
              iconStart="plus"
              className={styles.addCountry}
              disabled={!countries || rows.length >= MAX_COUNTRIES}
              onClick={addRow}
            >
              Add another country
            </Button>
            {rows.length >= MAX_COUNTRIES ? <p className={styles.note}>An itinerary can have up to {MAX_COUNTRIES} countries.</p> : null}
          </fieldset>

          {/* One date, so a plain date field: DateRangePicker's single mode puts a legend above its own label. */}
          <TextField
            id={FIELD_IDS.startDate}
            label="Start date"
            type="date"
            min={today()}
            value={startDate}
            error={errors.startDate}
            onChange={(e) => changeStartDate(e.target.value)}
            onBlur={() => blurCheck("startDate", startDate, checkStartDate(startDate))}
          />

          <RadioGroup
            legend="Who can see it"
            name="visibility"
            value={visibility}
            onChange={setVisibility}
            options={[
              { value: "PRIVATE", label: "Private", description: "Only you can see it." },
              { value: "PUBLIC", label: "Public", description: "Listed in Browse itineraries as soon as it's created, before you add any days. Anyone can read and copy it. You can make it private again at any time." },
            ]}
          />
        </form>
      ) : null}
    </Dialog>
  );
}

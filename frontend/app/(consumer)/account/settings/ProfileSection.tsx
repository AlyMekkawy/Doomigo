"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { SettingsSection } from "@/src/components/layouts";
import { Alert, Button, CurrencySelect, TextField, useToast } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { refreshSession } from "@/src/lib/session";
import { ErrorSummary, useFieldErrors } from "./form-kit";
import { checkName, checkPhone, MAX_NAME, normalizePhone, PHONE_EXAMPLE, profileMessage, type Profile } from "./settings-rules";
import styles from "./settings.module.css";

type Field = "name" | "phone" | "displayCurrency";
const FIELDS: readonly Field[] = ["name", "phone", "displayCurrency"];

type Values = { name: string; phone: string; displayCurrency: string };
type Notice = { tone: "info" | "danger"; title: string; items?: string[] };

const fromProfile = (p: Profile): Values => ({ name: p.name, phone: p.phone ?? "", displayCurrency: p.displayCurrency ?? "" });

/**
 * C-17 · Profile (ACC-09): name, phone and preferred currency, one Save (the page's one primary).
 * Only changed fields are sent; the API saves nothing unless every field it gets is valid.
 */
export function ProfileSection({ profile, locked, onDirtyChange }: { profile: Profile; locked: boolean; onDirtyChange: (dirty: boolean) => void }) {
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const ids = { name: useId(), phone: useId(), displayCurrency: useId() };
  const [saved, setSaved] = useState(profile);
  const [values, setValues] = useState(() => fromProfile(profile));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const checks = useFieldErrors(FIELDS);
  const { toast } = useToast();

  const check = (field: Field, v: Values) =>
    field === "name" ? checkName(v.name) : field === "phone" ? checkPhone(v.phone, saved.phone) : null;

  const changes = (v: Values) => {
    const patch: Partial<Record<Field, string>> = {};
    if (v.name.trim() !== saved.name) patch.name = v.name.trim();
    if (normalizePhone(v.phone) !== (saved.phone ?? "")) patch.phone = normalizePhone(v.phone);
    if (v.displayCurrency && v.displayCurrency !== (saved.displayCurrency ?? "")) patch.displayCurrency = v.displayCurrency;
    return patch;
  };
  const dirty = Object.keys(changes(values)).length > 0;
  // The page warns before leaving with unsaved changes.
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  function update(field: Field, value: string) {
    const next = { ...values, [field]: value };
    setValues(next);
    setNotice(null);
    if (checks.errors[field]) checks.set(field, check(field, next));
  }

  const blur = (field: Field) => checks.set(field, check(field, values));

  function discard() {
    setValues(fromProfile(saved));
    checks.reset();
    setNotice(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    setNotice(null);
    const found = { name: check("name", values), phone: check("phone", values), displayCurrency: null };
    if (checks.report(found, formRef.current)) return;
    const patch = changes(values);
    if (!Object.keys(patch).length) return setNotice({ tone: "info", title: "No changes to save." });

    setBusy(true);
    try {
      const updated = await api<Profile>("/users/me", { method: "PATCH", body: patch });
      setSaved(updated);
      setValues(fromProfile(updated));
      // A toast, not an inline notice: on a phone the top of the card is off screen while Save is in view.
      toast({ tone: "success", title: "Profile saved." });
      if (updated.name !== saved.name) refreshSession(); // the header shows the name and initials
    } catch (err) {
      if (err instanceof ApiError && err.code === "VALIDATION_FAILED") {
        const details = fieldErrors(err);
        const onFields: Partial<Record<Field, string>> = {};
        const other: string[] = [];
        for (const [field, message] of Object.entries(details)) {
          if ((FIELDS as readonly string[]).includes(field)) onFields[field as Field] = profileMessage(field, message);
          else other.push(message);
        }
        const shown = checks.report(onFields, formRef.current);
        // Never silent: a rejection that names no field here still says the save failed.
        if (other.length || !shown) {
          setNotice({ tone: "danger", title: "We couldn't save your profile", items: other.length ? other : ["Check your changes and try again."] });
        }
      } else {
        const offline = err instanceof ApiError && err.code === "NETWORK_ERROR";
        setNotice({
          tone: "danger",
          title: "We couldn't save your profile",
          items: [offline ? "Check your connection and try again." : "Something went wrong on our side. Please try again."],
        });
      }
    } finally {
      setBusy(false);
    }
  }

  const listed = checks.listed.map((field) => ({ id: ids[field], message: checks.errors[field]! }));

  return (
    <SettingsSection
      id="profile"
      title="Profile"
      description="Your name, phone number and the currency for itinerary budgets."
      dirty={dirty}
      footer={
        <>
          <Button variant="ghost" onClick={discard} disabled={!dirty || busy || locked}>Discard</Button>
          <Button type="submit" form={formId} variant="primary" loading={busy} loadingLabel="Saving…" disabled={locked}>Save</Button>
        </>
      }
    >
      {/* method="post": a submit before hydration never puts field values in the URL or server logs. */}
      <form ref={formRef} id={formId} method="post" noValidate onSubmit={submit} className={styles.form} aria-label="Profile">
        {checks.showSummary ? <ErrorSummary title="Fix these to save your profile" items={listed} summaryRef={checks.summaryRef} /> : null}
        {notice ? (
          <Alert tone={notice.tone} title={notice.title}>
            {notice.items?.length ? (
              <ul className={styles.summaryList}>
                {notice.items.map((item, i) => <li key={`${i}-${item}`}>{item}</li>)}
              </ul>
            ) : null}
          </Alert>
        ) : null}
        <TextField
          id={ids.name}
          label="Name"
          autoComplete="name"
          maxLength={MAX_NAME}
          value={values.name}
          error={checks.errors.name}
          onChange={(e) => update("name", e.target.value)}
          onBlur={() => blur("name")}
        />
        {/* Plain text, not a read-only field: it can't be edited, so it shouldn't look editable or take a Tab stop. */}
        <div className={styles.readonly}>
          <span className={styles.readonlyLabel}>Email</span>
          <span className={styles.readonlyValue}>{saved.email}</span>
          <span className={styles.readonlyHelp}>Your sign-in email can&apos;t be changed here.</span>
        </div>
        <TextField
          id={ids.phone}
          label="Phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          optional={!saved.phone}
          help={
            saved.phone
              ? `With the country code, like ${PHONE_EXAMPLE}. You can change it, but not remove it yet.`
              : `With the country code, like ${PHONE_EXAMPLE}.`
          }
          value={values.phone}
          error={checks.errors.phone}
          onChange={(e) => update("phone", e.target.value)}
          onBlur={() => blur("phone")}
        />
        <CurrencySelect
          id={ids.displayCurrency}
          label="Preferred currency"
          // Once saved it can be changed but not cleared, so there's no empty choice then.
          optional={!saved.displayCurrency}
          placeholder={saved.displayCurrency ? "" : "Choose a currency"}
          help="Itinerary budgets are shown in this currency. Booking prices stay in their own currency."
          value={values.displayCurrency}
          error={checks.errors.displayCurrency}
          onChange={(e) => update("displayCurrency", e.target.value)}
        />
      </form>
    </SettingsSection>
  );
}

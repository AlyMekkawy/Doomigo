"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { SettingsSection } from "@/src/components/layouts";
import { Alert, Button, ButtonLink, TextField } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { PASSWORD_HELP, PASSWORD_RULE } from "@/src/lib/auth";
import { ErrorSummary, useFieldErrors } from "./form-kit";
import { checkConfirm, checkCurrentPassword, checkNewPassword, lockedMessage, passwordMessage, SIGN_IN_AGAIN } from "./settings-rules";
import styles from "./settings.module.css";

type Field = "currentPassword" | "newPassword" | "confirm";
const FIELDS: readonly Field[] = ["currentPassword", "newPassword", "confirm"];
const EMPTY = { currentPassword: "", newPassword: "", confirm: "" };

type Notice = { tone: "success" | "danger"; title: string; body?: string; locked?: boolean };

/**
 * C-17 · Password (ACC-08): the current password, then the new one twice. The API keeps this session
 * and signs out every other one. Wrong current passwords count toward the sign-in lockout (ACC-05).
 */
export function PasswordSection({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const ids = { currentPassword: useId(), newPassword: useId(), confirm: useId() };
  const [values, setValues] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const checks = useFieldErrors(FIELDS);

  const dirty = Object.values(values).some(Boolean);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const check = (field: Field, v: typeof EMPTY) =>
    field === "currentPassword"
      ? checkCurrentPassword(v.currentPassword)
      : field === "newPassword"
        ? checkNewPassword(v.newPassword, v.currentPassword, PASSWORD_RULE)
        : checkConfirm(v.confirm, v.newPassword);

  function update(field: Field, value: string) {
    const next = { ...values, [field]: value };
    setValues(next);
    if (notice?.tone === "success") setNotice(null);
    // Re-check what shows an error; the new password's checks also depend on the other two fields.
    for (const f of FIELDS) if (checks.errors[f]) checks.set(f, check(f, next));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (notice?.locked) return;
    setNotice(null);
    const found = { currentPassword: check("currentPassword", values), newPassword: check("newPassword", values), confirm: check("confirm", values) };
    if (checks.report(found, formRef.current)) return;

    setBusy(true);
    try {
      await api("/auth/change-password", { method: "PATCH", body: { currentPassword: values.currentPassword, newPassword: values.newPassword } });
      setValues(EMPTY);
      checks.reset();
      setNotice({ tone: "success", title: "Password changed.", body: "You're still signed in here; we signed you out on your other devices." });
    } catch (err) {
      if (err instanceof ApiError && err.code === "ACCOUNT_LOCKED") {
        setValues(EMPTY);
        checks.reset();
        setNotice({ tone: "danger", title: "Your account is locked", body: lockedMessage((err.details as { lockedUntil?: unknown } | undefined)?.lockedUntil), locked: true });
      } else if (err instanceof ApiError && err.code === "VALIDATION_FAILED") {
        const details = fieldErrors(err);
        checks.report(
          {
            currentPassword: details.currentPassword ? passwordMessage("currentPassword", details.currentPassword) : null,
            newPassword: details.newPassword ? passwordMessage("newPassword", details.newPassword) : null,
          },
          formRef.current,
        );
      } else {
        const offline = err instanceof ApiError && err.code === "NETWORK_ERROR";
        setNotice({ tone: "danger", title: "We couldn't change your password", body: offline ? "Check your connection and try again." : "Something went wrong on our side. Please try again." });
      }
    } finally {
      setBusy(false);
    }
  }

  const listed = checks.listed.map((field) => ({ id: ids[field], message: checks.errors[field]! }));

  return (
    <SettingsSection
      id="password"
      title="Password"
      description="Enter your current password, then the new one. Other devices are signed out."
      dirty={dirty}
      footer={
        <Button type="submit" form={formId} loading={busy} loadingLabel="Changing…" disabled={notice?.locked}>
          Change password
        </Button>
      }
    >
      {/* method="post": a submit before hydration never puts passwords in the URL or server logs. */}
      <form ref={formRef} id={formId} method="post" noValidate onSubmit={submit} className={styles.form} aria-label="Password">
        {checks.showSummary ? <ErrorSummary title="Fix these to change your password" items={listed} summaryRef={checks.summaryRef} /> : null}
        {notice ? (
          <Alert tone={notice.tone} title={notice.title} action={notice.locked ? <ButtonLink href={SIGN_IN_AGAIN} size="sm">Sign in</ButtonLink> : undefined}>
            {notice.body}
          </Alert>
        ) : null}
        <TextField
          id={ids.currentPassword}
          label="Current password"
          type="password"
          autoComplete="current-password"
          value={values.currentPassword}
          error={checks.errors.currentPassword}
          onChange={(e) => update("currentPassword", e.target.value)}
          // Tabbing through an untouched section flags nothing.
          onBlur={() => dirty && checks.set("currentPassword", check("currentPassword", values))}
        />
        <TextField
          id={ids.newPassword}
          label="New password"
          type="password"
          autoComplete="new-password"
          help={PASSWORD_HELP}
          value={values.newPassword}
          error={checks.errors.newPassword}
          onChange={(e) => update("newPassword", e.target.value)}
          onBlur={() => values.newPassword && checks.set("newPassword", check("newPassword", values))}
        />
        <TextField
          id={ids.confirm}
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          value={values.confirm}
          error={checks.errors.confirm}
          onChange={(e) => update("confirm", e.target.value)}
          onBlur={() => values.confirm && checks.set("confirm", check("confirm", values))}
        />
      </form>
    </SettingsSection>
  );
}

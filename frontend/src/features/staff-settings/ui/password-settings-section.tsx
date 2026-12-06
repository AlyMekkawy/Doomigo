"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { SettingsSection } from "@/src/components/layouts";
import { Alert, Button, TextField, useToast } from "@/src/components/ui";
import { api } from "@/src/lib/api";
import { focusFirstError, PASSWORD_HELP } from "@/src/lib/auth";
import { createChangeStaffPasswordUseCase } from "../application/staff-settings.use-cases";
import {
  validatePasswordDraft,
  type PasswordFormDraft,
  type PasswordFormErrors,
  type PasswordFormField,
} from "../domain/staff-settings.rules";
import {
  AccountLockedSettingsError,
  SETTINGS_SIGN_IN_AGAIN,
  settingsErrorMessage,
  UnauthorizedSettingsError,
  ValidationSettingsError,
} from "../infrastructure/staff-settings.errors";
import { createStaffPasswordHttpGateway } from "../infrastructure/staff-settings.http-gateway";
import styles from "./staff-settings-view.module.css";

const EMPTY_PASSWORD_DRAFT: PasswordFormDraft = {
  currentPassword: "",
  newPassword: "",
  confirmPassword: "",
};

/** "…signed you out. Try again after 14:30." (24h, as the sign-in page); 15 minutes without a time. */
function lockedDescription(lockedUntil: string | undefined): string {
  const until = lockedUntil ? new Date(lockedUntil) : null;
  const time = until && !Number.isNaN(until.getTime())
    ? until.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    : null;
  return `Too many wrong passwords, so we signed you out. ${time ? `Try again after ${time}.` : "Try again in 15 minutes."}`;
}

/** SettingsSection (shared) renders the heading as `<id>-title`; it isn't focusable on its own. */
function focusSectionHeading() {
  const heading = document.getElementById("password-title");
  heading?.setAttribute("tabindex", "-1");
  heading?.focus();
}

/** ACC-08 · Staff password change form (re-authenticates with current password). */
export function PasswordSettingsSection() {
  const router = useRouter();
  const { toast } = useToast();

  const [draft, setDraft] = useState<PasswordFormDraft>(EMPTY_PASSWORD_DRAFT);
  const [errors, setErrors] = useState<PasswordFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const changePassword = useMemo(
    () => createChangeStaffPasswordUseCase(createStaffPasswordHttpGateway(api)),
    [],
  );

  const dirty = Boolean(draft.currentPassword || draft.newPassword || draft.confirmPassword);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const checkField = (field: PasswordFormField, nextDraft = draft) => {
    const res = validatePasswordDraft(nextDraft);
    setErrors((prev) => ({ ...prev, [field]: res.errors[field] }));
  };

  const updateField = (field: PasswordFormField, value: string) => {
    const next = { ...draft, [field]: value };
    setDraft(next);
    if (errors[field] || (field === "newPassword" && errors.confirmPassword)) {
      const res = validatePasswordDraft(next);
      setErrors((prev) => ({
        ...prev,
        [field]: res.errors[field],
        ...(field === "newPassword" && errors.confirmPassword
          ? { confirmPassword: res.errors.confirmPassword }
          : {}),
      }));
    }
  };

  const reset = () => {
    setDraft(EMPTY_PASSWORD_DRAFT);
    setErrors({});
    setFormError(null);
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setFormError(null);

    const res = validatePasswordDraft(draft);
    setErrors(res.errors);
    if (Object.values(res.errors).some(Boolean) || !res.input) {
      focusFirstError(form);
      return;
    }

    setBusy(true);
    try {
      await changePassword(draft);
      setDraft(EMPTY_PASSWORD_DRAFT);
      setErrors({});
      focusSectionHeading(); // the cleared form disables the button that had focus
      toast({
        title: "Password updated",
        description: "Other signed-in devices have been logged out.",
        tone: "success",
      });
    } catch (err) {
      if (err instanceof AccountLockedSettingsError) {
        // A danger toast stays until dismissed, so the unlock time is still there on the sign-in page.
        toast({ title: "Account temporarily locked", description: lockedDescription(err.lockedUntil), tone: "danger" });
        router.replace("/sign-in");
        router.refresh();
        return;
      }
      // api() only redirects on SESSION_EXPIRED; any other 401 also means signed out, so every retry would fail.
      if (err instanceof UnauthorizedSettingsError) {
        router.replace(SETTINGS_SIGN_IN_AGAIN);
        return;
      }
      if (err instanceof ValidationSettingsError) {
        setErrors({
          currentPassword: err.fieldErrors.currentPassword,
          newPassword: err.fieldErrors.newPassword,
        });
        // No field named: nothing to focus in the form, so the heading above the message takes it.
        if (err.fieldErrors.currentPassword || err.fieldErrors.newPassword) focusFirstError(form);
        else focusSectionHeading();
      }
      setFormError(settingsErrorMessage(err, "We couldn't update your password. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection
        id="password"
        title="Password"
        description="Re-enter your current password to set a new one. Other active sessions will be signed out."
        dirty={dirty}
        footer={
          <>
            <Button variant="ghost" disabled={!dirty || busy} onClick={reset}>
              Clear
            </Button>
            <Button
              type="submit"
              variant="strong"
              disabled={!dirty}
              loading={busy}
              loadingLabel="Updating…"
            >
              Update password
            </Button>
          </>
        }
      >
        {formError ? (
          <Alert tone="danger" title="Couldn't update password">
            {formError}
          </Alert>
        ) : null}

        <div className={styles.formBody}>
          <div className={styles.fullRow}>
            <TextField
              label="Current password"
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              value={draft.currentPassword}
              error={errors.currentPassword}
              onBlur={() => dirty && checkField("currentPassword")}
              onChange={(e) => updateField("currentPassword", e.target.value)}
            />
          </div>
          <TextField
            label="New password"
            name="newPassword"
            type="password"
            autoComplete="new-password"
            help={PASSWORD_HELP}
            value={draft.newPassword}
            error={errors.newPassword}
            onBlur={() => dirty && checkField("newPassword")}
            onChange={(e) => updateField("newPassword", e.target.value)}
          />
          <TextField
            label="Confirm new password"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            value={draft.confirmPassword}
            error={errors.confirmPassword}
            onBlur={() => dirty && checkField("confirmPassword")}
            onChange={(e) => updateField("confirmPassword", e.target.value)}
          />
        </div>
      </SettingsSection>
    </form>
  );
}

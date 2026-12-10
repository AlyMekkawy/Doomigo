"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { AuthCard } from "@/src/components/layouts";
import { Alert, Button, ButtonLink, TextField } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { focusFirstError, homeFor, PASSWORD_HELP, PASSWORD_RULE, type SessionUser } from "@/src/lib/auth";

type Fields = "newPassword" | "confirm";
type Outcome = "form" | "done" | "expiredLink" | "expiredSession";
const noSubmit = (e: FormEvent) => e.preventDefault();

/**
 * A-05 · Set a new password (ACC-07, ACC-07a).
 * With `token` (emailed link): resets and asks the user to sign in. Without (after PASSWORD_CHANGE_REQUIRED):
 * the backend reads the httpOnly password_change_token cookie and starts a session.
 */
export function ResetPasswordForm({ token, temporary }: { token?: string; temporary: boolean }) {
  const router = useRouter();
  const [values, setValues] = useState<Record<Fields, string>>({ newPassword: "", confirm: "" });
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(token || temporary ? "form" : "expiredLink");
  const [doneMessage, setDoneMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const rule = (field: Fields, v: Record<Fields, string>) =>
    field === "newPassword"
      ? PASSWORD_RULE.test(v.newPassword) ? undefined : "Use at least 8 characters, with a letter and a digit."
      : v.confirm === v.newPassword ? undefined : "Enter the same password again.";
  const bind = (field: Fields) => ({
    value: values[field],
    error: errors[field],
    onBlur: () => setErrors((e) => ({ ...e, [field]: rule(field, values) })),
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const next = { ...values, [field]: e.target.value };
      setValues(next);
      if (errors[field]) setErrors((x) => ({ ...x, [field]: rule(field, next) }));
    },
  });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setFormError(null);
    const found = { newPassword: rule("newPassword", values), confirm: rule("confirm", values) };
    setErrors(found);
    if (found.newPassword || found.confirm) return focusFirstError(form);

    setBusy(true);
    try {
      if (token) {
        const res = await api<{ message: string }>("/auth/reset-password", { body: { token, newPassword: values.newPassword } });
        setDoneMessage(res.message);
        setOutcome("done");
      } else {
        const user = await api<SessionUser>("/auth/reset-password", { body: { newPassword: values.newPassword } });
        router.replace(homeFor(user.role));
        router.refresh();
        return;
      }
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      const fields = fieldErrors(err);
      if (err.code === "INVALID_PASSWORD_RESET_TOKEN" || fields.token) setOutcome("expiredLink");
      else if (err.code === "UNAUTHENTICATED") setOutcome("expiredSession");
      else if (fields.newPassword) {
        setErrors({ newPassword: fields.newPassword });
        focusFirstError(form);
      } else setFormError(err.message);
    }
    setBusy(false);
  }

  if (outcome === "done") {
    return (
      <AuthCard title="Password updated" onSubmit={noSubmit}>
        <Alert tone="success" title={doneMessage || "Your password has been reset."} />
        <ButtonLink href="/sign-in" variant="primary" fullWidth>Sign in</ButtonLink>
      </AuthCard>
    );
  }

  if (outcome === "expiredLink") {
    return (
      <AuthCard
        title="This reset link doesn't work"
        description="Reset links work once and expire after 30 minutes. Ask for a new one and we'll email it to you."
        onSubmit={noSubmit}
        footer={<Link href="/sign-in">Back to sign in</Link>}
      >
        <ButtonLink href="/forgot-password" variant="primary" fullWidth>Send a new link</ButtonLink>
      </AuthCard>
    );
  }

  if (outcome === "expiredSession") {
    return (
      <AuthCard
        title="Please sign in again"
        description="For your security, you have 10 minutes to set a new password after signing in. Sign in with your temporary password to try again."
        onSubmit={noSubmit}
      >
        <ButtonLink href="/sign-in" variant="primary" fullWidth>Sign in</ButtonLink>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title={temporary && !token ? "Choose your own password" : "Set a new password"}
      description={
        temporary && !token
          ? "You signed in with a temporary password. Set your own to continue."
          : "Choose a new password for your account. You'll sign in with it afterwards."
      }
      error={formError}
      onSubmit={onSubmit}
    >
      <TextField label="New password" type="password" name="newPassword" autoComplete="new-password" help={PASSWORD_HELP} {...bind("newPassword")} />
      <TextField label="Confirm new password" type="password" name="confirm" autoComplete="new-password" {...bind("confirm")} />
      <Button type="submit" variant="primary" fullWidth loading={busy} loadingLabel="Saving…">Save new password</Button>
    </AuthCard>
  );
}

/** The form with ?token= and ?mode= read in the browser, so the page itself can be static (docs/RENDERING.md). */
export function ResetPasswordFromQuery() {
  const query = useSearchParams();
  return <ResetPasswordForm token={query.get("token") || undefined} temporary={query.get("mode") === "temporary"} />;
}

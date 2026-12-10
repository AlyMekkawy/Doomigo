"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { AuthCard } from "@/src/components/layouts";
import { Button, TextField } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { EMAIL_SHAPE, focusFirstError, homeFor, safeNext, type SessionUser } from "@/src/lib/auth";

type Fields = "email" | "password";
const RULES: Record<Fields, (v: string) => string | undefined> = {
  email: (v) => (!v.trim() ? "Enter your email address." : EMAIL_SHAPE.test(v.trim()) ? undefined : "Enter an email address like name@example.com."),
  password: (v) => (v ? undefined : "Enter your password."),
};

/** A-01 · Sign in (ACC-04, ACC-05, ACC-10). */
export function SignInForm({ next, expired = false }: { next?: string; expired?: boolean }) {
  const router = useRouter();
  const [values, setValues] = useState<Record<Fields, string>>({ email: "", password: "" });
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const check = (field: Fields, value: string) => setErrors((e) => ({ ...e, [field]: RULES[field](value) }));
  const bind = (field: Fields) => ({
    value: values[field],
    error: errors[field],
    onBlur: () => check(field, values[field]),
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      setValues((v) => ({ ...v, [field]: e.target.value }));
      if (errors[field]) check(field, e.target.value);
    },
  });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setFormError(null);
    const found = { email: RULES.email(values.email), password: RULES.password(values.password) };
    setErrors(found);
    if (found.email || found.password) return focusFirstError(form);

    setBusy(true);
    try {
      const user = await api<SessionUser>("/auth/login", { body: values });
      // The header's Sign in link passes the page it was on; from / that means the role's own home.
      const target = safeNext(next);
      router.replace(target && target !== "/" ? target : homeFor(user.role));
      router.refresh();
    } catch (err) {
      setBusy(false);
      if (!(err instanceof ApiError)) throw err;
      switch (err.code) {
        case "PASSWORD_CHANGE_REQUIRED":
          router.push("/reset-password?mode=temporary");
          return;
        case "UNAUTHENTICATED":
          return setFormError("Email or password is incorrect. Check them and try again.");
        case "ACCOUNT_LOCKED": {
          const until = (err.details as { lockedUntil?: string } | undefined)?.lockedUntil;
          const time = until ? new Date(until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
          return setFormError(`Too many failed attempts, so this account is locked for now. ${time ? `Try again after ${time}.` : "Try again in 15 minutes."}`);
        }
        case "ACCOUNT_SUSPENDED":
          return setFormError("This account has been suspended, so it can't sign in.");
        case "VALIDATION_FAILED":
          setErrors(fieldErrors(err));
          return focusFirstError(form);
        default:
          return setFormError(err.message);
      }
    }
  }

  return (
    <AuthCard
      title="Sign in"
      description={
        expired
          ? "You were signed out after 30 minutes without activity. Sign in again to pick up where you left off."
          : "Welcome back. Pick up where you left off."
      }
      error={formError}
      onSubmit={onSubmit}
      footer={
        <>
          <Link href="/forgot-password">Forgot your password?</Link>
          <span>New to Doomigo? <Link href="/register">Create an account</Link></span>
        </>
      }
    >
      <TextField label="Email" type="email" name="email" autoComplete="email" inputMode="email" {...bind("email")} />
      <TextField label="Password" type="password" name="password" autoComplete="current-password" {...bind("password")} />
      <Button type="submit" variant="primary" fullWidth loading={busy} loadingLabel="Signing in…">Sign in</Button>
    </AuthCard>
  );
}

/** The form with its ?next= and ?reason= read in the browser, so the page itself can be static (docs/RENDERING.md). */
export function SignInFromQuery() {
  const query = useSearchParams();
  return <SignInForm next={query.get("next") ?? undefined} expired={query.get("reason") === "expired"} />;
}

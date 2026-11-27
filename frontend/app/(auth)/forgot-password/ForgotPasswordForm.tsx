"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AuthCard } from "@/src/components/layouts";
import { Alert, Button, TextField } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { EMAIL_SHAPE, focusFirstError } from "@/src/lib/auth";

const checkEmail = (v: string) =>
  !v.trim() ? "Enter your email address." : EMAIL_SHAPE.test(v.trim()) ? undefined : "Enter an email address like name@example.com.";

/** A-04 · Forgot password. Always shows the API's neutral message, so it never reveals whether an account exists. */
export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setFormError(null);
    const found = checkEmail(email);
    setError(found);
    if (found) return focusFirstError(form);

    setBusy(true);
    try {
      const res = await api<{ message: string }>("/auth/forgot-password", { body: { email } });
      setSentMessage(res.message);
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      const field = fieldErrors(err).email;
      if (field) {
        setError(field);
        focusFirstError(form);
      } else setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (sentMessage) {
    return (
      <AuthCard title="Check your inbox" onSubmit={(e) => e.preventDefault()} footer={<Link href="/sign-in">Back to sign in</Link>}>
        <Alert tone="success" title={sentMessage}>The link works once and expires after 30 minutes.</Alert>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Reset your password"
      description="Enter the email you signed up with and we'll send you a link to set a new password."
      error={formError}
      onSubmit={onSubmit}
      footer={<span>Remembered it? <Link href="/sign-in">Sign in</Link></span>}
    >
      <TextField
        label="Email"
        type="email"
        name="email"
        autoComplete="email"
        inputMode="email"
        value={email}
        error={error}
        onBlur={() => setError(checkEmail(email))}
        onChange={(e) => {
          setEmail(e.target.value);
          if (error) setError(checkEmail(e.target.value));
        }}
      />
      <Button type="submit" variant="primary" fullWidth loading={busy} loadingLabel="Sending…">Send reset link</Button>
    </AuthCard>
  );
}

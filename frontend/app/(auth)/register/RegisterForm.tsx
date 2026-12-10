"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { AuthCard } from "@/src/components/layouts";
import { Button, Checkbox, Icon, TextField } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { EMAIL_SHAPE, focusFirstError, PASSWORD_HELP, PASSWORD_RULE } from "@/src/lib/auth";
import styles from "../auth.module.css";

type TextFields = "name" | "email" | "password";
const RULES: Record<TextFields, (v: string) => string | undefined> = {
  name: (v) => (!v.trim() ? "Enter your name." : v.trim().length > 100 ? "Keep your name to 100 characters or fewer." : undefined),
  email: (v) => (!v.trim() ? "Enter your email address." : EMAIL_SHAPE.test(v.trim()) ? undefined : "Enter an email address like name@example.com."),
  password: (v) => (PASSWORD_RULE.test(v) ? undefined : "Use at least 8 characters, with a letter and a digit."),
};
const TERMS_ERROR = "Accept the terms and privacy policy to create an account.";

/** A-02 · Create account (ACC-01, ACC-02). Registering does not sign the user in. */
export function RegisterForm() {
  const router = useRouter();
  const [values, setValues] = useState<Record<TextFields, string>>({ name: "", email: "", password: "" });
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const check = (field: TextFields, value: string) => setErrors((e) => ({ ...e, [field]: RULES[field](value) }));
  const bind = (field: TextFields) => ({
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
    const found = {
      name: RULES.name(values.name),
      email: RULES.email(values.email),
      password: RULES.password(values.password),
      acceptedTerms: acceptedTerms ? undefined : TERMS_ERROR,
    };
    setErrors(found);
    if (Object.values(found).some(Boolean)) return focusFirstError(form);

    setBusy(true);
    try {
      await api("/auth/register", { body: { ...values, acceptedTerms } });
      router.push("/verify-email?sent=1");
    } catch (err) {
      setBusy(false);
      if (!(err instanceof ApiError)) throw err;
      const fields = fieldErrors(err);
      if (Object.keys(fields).length) {
        setErrors(fields);
        return focusFirstError(form);
      }
      setFormError(err.message);
    }
  }

  return (
    <AuthCard
      title="Create your account"
      description="Plan trips day by day, keep your bookings together, and share your stories."
      error={formError}
      onSubmit={onSubmit}
      footer={<span>Already have an account? <Link href="/sign-in">Sign in</Link></span>}
    >
      <TextField label="Name" name="name" autoComplete="name" maxLength={100} {...bind("name")} />
      <TextField label="Email" type="email" name="email" autoComplete="email" inputMode="email" {...bind("email")} />
      <TextField label="Password" type="password" name="password" autoComplete="new-password" help={PASSWORD_HELP} {...bind("password")} />
      <Checkbox
        name="acceptedTerms"
        checked={acceptedTerms}
        onChange={(e) => {
          setAcceptedTerms(e.target.checked);
          if (errors.acceptedTerms) setErrors((x) => ({ ...x, acceptedTerms: e.target.checked ? undefined : TERMS_ERROR }));
        }}
        aria-invalid={errors.acceptedTerms ? true : undefined}
        aria-describedby={errors.acceptedTerms ? "terms-error" : undefined}
        label={<span>I agree to the <Link href="/terms">terms</Link> and <Link href="/privacy">privacy policy</Link></span>}
      />
      {errors.acceptedTerms ? (
        <p id="terms-error" className={styles.checkError}><Icon name="error" size={16} />{errors.acceptedTerms}</p>
      ) : null}
      <Button type="submit" variant="primary" fullWidth loading={busy} loadingLabel="Creating your account…">Create account</Button>
    </AuthCard>
  );
}

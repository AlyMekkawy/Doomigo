"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { SettingsSection } from "@/src/components/layouts";
import { Alert, Button, ButtonLink, ConfirmDialog, TextField } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { checkCurrentPassword, lockedMessage, passwordMessage, SIGN_IN_AGAIN, upcomingSummary } from "./settings-rules";
import styles from "./settings.module.css";

type Notice = { tone: "warning" | "danger"; title: string; body: string; action?: "bookings" | "signIn" };

/**
 * C-17 · Deactivate account (ACC-12), last. The API asks for the current password and refuses while
 * the user has upcoming Confirmed bookings. ConfirmDialog has no room for a field, so the password is
 * entered here first; the dialog then asks the question and holds the only red button.
 */
export function DeactivateSection({ onDeactivated }: { onDeactivated: () => void }) {
  const formId = useId();
  const passwordId = useId();
  const noticeRef = useRef<HTMLDivElement>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  // Where focus goes once the dialog has closed. The dialog's own effect runs first (child effects
  // run before parent ones) and returns focus to the button; this one then moves it on.
  const focusNext = useRef<"password" | "notice" | null>(null);

  useEffect(() => {
    if (open || !focusNext.current) return;
    const target = focusNext.current === "password" ? document.getElementById(passwordId) : noticeRef.current;
    focusNext.current = null;
    target?.focus();
  }, [open, notice, error, passwordId]);

  function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (notice?.action === "signIn") return;
    const found = checkCurrentPassword(password);
    setError(found);
    if (found) return document.getElementById(passwordId)?.focus();
    setNotice(null);
    setDialogError(null);
    setOpen(true);
  }

  async function deactivate() {
    setDialogError(null);
    try {
      await api("/users/me", { method: "DELETE", body: { password } });
      setOpen(false);
      onDeactivated();
    } catch (err) {
      if (!(err instanceof ApiError)) return setDialogError("Something went wrong. Please try again.");
      if (err.code === "VALIDATION_FAILED" && fieldErrors(err).password) {
        focusNext.current = "password";
        setOpen(false);
        setError(passwordMessage("password", fieldErrors(err).password));
        return;
      }
      if (err.code === "ACCOUNT_HAS_UPCOMING_BOOKINGS") {
        const summary = upcomingSummary(err.details);
        focusNext.current = "notice";
        setOpen(false);
        setNotice({
          tone: "warning",
          title: "You have upcoming bookings",
          body: `${summary ? `${summary} ` : ""}Cancel them or wait until they're over, then try again.`,
          action: "bookings",
        });
        return;
      }
      if (err.code === "ACCOUNT_LOCKED") {
        focusNext.current = "notice";
        setOpen(false);
        setPassword("");
        setNotice({ tone: "danger", title: "Your account is locked", body: lockedMessage((err.details as { lockedUntil?: unknown } | undefined)?.lockedUntil), action: "signIn" });
        return;
      }
      if (err.code === "NETWORK_ERROR") return setDialogError("We couldn't reach Doomigo. Check your connection and try again.");
      setDialogError("We couldn't deactivate your account. Please try again.");
    }
  }

  return (
    <SettingsSection
      id="deactivate"
      title="Deactivate account"
      description="You won't be able to sign in. Your stories and public itineraries are hidden; your comments and reviews show as “Deleted user”. Your bookings and payments are kept."
      footer={
        <Button type="submit" form={formId} disabled={notice?.action === "signIn"}>
          Deactivate account
        </Button>
      }
    >
      {/* method="post": a submit before hydration never puts the password in the URL or server logs. */}
      <form id={formId} method="post" noValidate onSubmit={ask} className={styles.form} aria-label="Deactivate account">
        <p className={styles.note}>
          <strong>You can&apos;t deactivate while you have upcoming confirmed bookings.</strong>
        </p>
        {notice ? (
          <div ref={noticeRef} tabIndex={-1} className={styles.focusTarget}>
            <Alert
              tone={notice.tone}
              icon={notice.tone === "warning" ? "warning" : undefined}
              title={notice.title}
              action={
                notice.action === "bookings" ? (
                  <ButtonLink href="/bookings" size="sm">View my bookings</ButtonLink>
                ) : notice.action === "signIn" ? (
                  <ButtonLink href={SIGN_IN_AGAIN} size="sm">Sign in</ButtonLink>
                ) : undefined
              }
            >
              {notice.body}
            </Alert>
          </div>
        ) : null}
        <TextField
          id={passwordId}
          label="Password"
          type="password"
          autoComplete="current-password"
          help="Enter your password to confirm."
          value={password}
          error={error ?? undefined}
          onChange={(e) => {
            setPassword(e.target.value);
            if (error) setError(checkCurrentPassword(e.target.value));
          }}
        />
      </form>
      <ConfirmDialog
        open={open}
        onCancel={() => setOpen(false)}
        onConfirm={deactivate}
        tone="destructive"
        title="Deactivate your account?"
        body="You'll be signed out on every device and can't sign in again. Unpaid bookings are cancelled."
        confirmLabel="Deactivate account"
        busyLabel="Deactivating…"
        error={dialogError ?? undefined}
      />
    </SettingsSection>
  );
}

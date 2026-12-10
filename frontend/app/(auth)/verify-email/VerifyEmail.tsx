"use client";

import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Wingo } from "@/src/components/brand";
import { AuthCard } from "@/src/components/layouts";
import { Alert, Button, ButtonLink, Spinner } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import type { Tone } from "@/src/lib/status";

type State = "verifying" | "verified" | "invalid" | "inbox";
type Notice = { tone: Tone; title: string; action?: ReactNode };

/** A-03 · Verify email (ACC-02). The emailed link opens this page with ?token=; we POST it so mail scanners can't spend it. */
export function VerifyEmail({ token, sent }: { token?: string; sent: boolean }) {
  const [state, setState] = useState<State>(token ? "verifying" : "inbox");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    // Tokens are single use; React dev mode runs effects twice, so verify only once.
    if (!token || started.current) return;
    started.current = true;
    api("/auth/verify-email", { body: { token } })
      .then(() => setState("verified"))
      .catch((err) => {
        setState("invalid");
        if (err instanceof ApiError && err.code === "NETWORK_ERROR") setNotice({ tone: "danger", title: err.message });
      });
  }, [token]);

  async function resend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      await api("/auth/verify-email/resend", { method: "POST" });
      setNotice({ tone: "success", title: "We've sent a new link. It works for 24 hours." });
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      switch (err.code) {
        case "VERIFICATION_RECENTLY_SENT": {
          const seconds = (err.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds ?? 60;
          setNotice({ tone: "warning", title: `We sent a link a moment ago. You can ask for another in ${seconds} seconds.` });
          break;
        }
        case "EMAIL_ALREADY_VERIFIED":
          setState("verified");
          break;
        case "UNAUTHENTICATED":
        case "SESSION_EXPIRED":
          setNotice({
            tone: "info",
            title: "Sign in to send a new link.",
            action: <Link href="/sign-in?next=/verify-email">Sign in</Link>,
          });
          break;
        default:
          setNotice({ tone: "danger", title: err.message });
      }
    } finally {
      setBusy(false);
    }
  }

  const noticeAlert = notice ? <Alert tone={notice.tone} title={notice.title} action={notice.action} /> : null;
  const resendButton = <Button type="submit" variant="primary" fullWidth loading={busy} loadingLabel="Sending…">Send a new link</Button>;

  if (state === "verifying") {
    return (
      <AuthCard title="Verifying your email" description="This only takes a moment." onSubmit={(e) => e.preventDefault()}>
        <Spinner label="Verifying your email" />
      </AuthCard>
    );
  }

  if (state === "verified") {
    return (
      <AuthCard
        art={<Wingo mood="happy" size={110} />}
        title="Your email is verified"
        description="You're all set to book flights and hotels."
        onSubmit={(e) => e.preventDefault()}
        footer={<Link href="/">Go to the home page</Link>}
      >
        <ButtonLink href="/sign-in" variant="primary" fullWidth>Sign in</ButtonLink>
      </AuthCard>
    );
  }

  if (state === "invalid") {
    return (
      <AuthCard
        title="This link has expired or was already used"
        description="Verification links work once and expire after 24 hours. Send yourself a new one."
        onSubmit={resend}
        footer={<Link href="/sign-in">Back to sign in</Link>}
      >
        {noticeAlert}
        {resendButton}
      </AuthCard>
    );
  }

  return (
    <AuthCard
      art={<Wingo mood="ready" size={110} />}
      title="Check your inbox"
      description={
        sent
          ? "We've emailed you a verification link. Open it to finish setting up your account. You'll need a verified email before you can book."
          : "Open the verification link we emailed you to finish setting up your account. You'll need a verified email before you can book."
      }
      onSubmit={resend}
      footer={<span>Already verified? <Link href="/sign-in">Sign in</Link></span>}
    >
      {noticeAlert}
      {resendButton}
    </AuthCard>
  );
}

/** The page's state with ?token= and ?sent= read in the browser, so the page itself can be static (docs/RENDERING.md). */
export function VerifyEmailFromQuery() {
  const query = useSearchParams();
  return <VerifyEmail token={query.get("token") || undefined} sent={query.get("sent") === "1"} />;
}

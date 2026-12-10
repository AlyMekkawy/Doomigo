import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyState } from "@/src/components/brand/EmptyState";
import type { SceneName } from "@/src/components/brand/Scene";
import { Alert } from "@/src/components/ui/Alert";
import { Button, ButtonLink } from "@/src/components/ui/Button";
import { Spinner } from "@/src/components/ui/Spinner";
import styles from "./States.module.css";

/*
 * A10 · Route-level states. They replace a page's content, never the shell (13-shells-and-layouts).
 * Used by every group's loading.tsx and error.tsx; pages can use them for their own fetches too.
 */

/** Route loading. Fades in after 300ms so quick loads show nothing (07-motion). */
export function LoadingState({ label = "Loading" }: { label?: string }) {
  return (
    <div className={styles.loading}>
      <Spinner size={28} label={label} />
    </div>
  );
}

export type ErrorStateProps = {
  /** Retry the failed render or fetch (error.tsx passes Next's retry). */
  onRetry?: () => void;
  /** Consumer and workspace pages may show Wingo ("serverError" or "offline"); checkout and management may not. */
  scene?: SceneName;
  title?: string;
  description?: ReactNode;
  /** "secondary" when the view already has its primary button, such as Search in an A3 page (one primary per view). */
  retryVariant?: "primary" | "secondary";
};

/** Something failed to load: say so plainly and offer a retry (GEN-16). */
export function ErrorState({
  onRetry,
  scene,
  title = "We couldn't load this page",
  description = "Something went wrong on our side. Please try again in a moment.",
  retryVariant = "primary",
}: ErrorStateProps) {
  const retry = onRetry ? <Button variant={retryVariant} onClick={onRetry}>Try again</Button> : null;
  return (
    <div className={styles.state}>
      <EmptyState scene={scene} compact={!scene} icon="error" title={title} description={description} actions={retry} />
    </div>
  );
}

/** A10 "no access" for 403: a signed-in user without the role. No Wingo on permission errors (08-mascot). */
export function NoAccess({
  title = "You don't have access to this page",
  description = "It's only available to Doomigo staff. If you think you should have access, contact an administrator.",
  homeHref = "/",
}: {
  title?: string;
  description?: ReactNode;
  homeHref?: string;
}) {
  return (
    <div className={styles.state}>
      <EmptyState
        compact
        icon="lock"
        title={title}
        description={description}
        actions={<ButtonLink href={homeHref} variant="primary">Go to the home page</ButtonLink>}
      />
    </div>
  );
}

/** ACC-02: booking stays blocked until the email is verified, so signed-in pages show this until it is. */
export function VerifyEmailBanner() {
  return (
    <div className={styles.banner}>
      <Alert
        tone="warning"
        title="Verify your email to book flights and hotels."
        action={<Link href="/verify-email">Verify email</Link>}
      >
        Open the link we emailed you, or send yourself a new one.
      </Alert>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/src/components/layouts";
import { Alert, Button, ButtonLink } from "@/src/components/ui";
import { PROVIDER_LABELS, ROLE_LABELS } from "../domain/moderator.rules";
import type { CreatedModerator, ProviderOption } from "../domain/moderator.types";
import styles from "./new-moderator-form.module.css";

/**
 * Shown in place of the form once the account exists. The accounts list (M-03) isn't built yet, so we stay
 * here. The temporary password is shown this once: the backend never returns or emails it.
 */
export function ModeratorCreated({
  created,
  provider,
  temporaryPassword,
  onAddAnother,
}: {
  created: CreatedModerator;
  provider: ProviderOption;
  temporaryPassword: string;
  onAddAnother: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => headingRef.current?.focus(), []);

  async function copyPassword() {
    try {
      await navigator.clipboard.writeText(temporaryPassword);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <div className={styles.created}>
      <PageHeader density="compact" title="New moderator" />
      <section className={styles.createdCard} aria-labelledby="moderator-created-title">
        <h2 id="moderator-created-title" ref={headingRef} tabIndex={-1} className={styles.createdTitle}>
          {created.name} can now sign in
        </h2>

        <dl className={styles.summaryList}>
          <div><dt>Name</dt><dd>{created.name}</dd></div>
          <div><dt>Email</dt><dd>{created.email}</dd></div>
          <div><dt>Role</dt><dd>{ROLE_LABELS[created.role]}</dd></div>
          <div><dt>{PROVIDER_LABELS[provider.type]}</dt><dd>{provider.name}</dd></div>
        </dl>

        <Alert tone="warning" title="Copy the temporary password now">
          It won&apos;t be shown again, and it isn&apos;t emailed. Share it with {created.name} securely. They must
          change it the first time they sign in.
        </Alert>
        <div className={styles.secret}>
          <span className={styles.secretValue}>
            <span className="dg-sr-only">Temporary password: </span>
            {temporaryPassword}
          </span>
          <Button size="sm" variant="secondary" onClick={() => void copyPassword()}>
            Copy
          </Button>
          <span className={styles.copied} aria-live="polite">
            {copy === "copied" ? "Copied" : copy === "failed" ? "Couldn't copy. Select the password and copy it yourself." : ""}
          </span>
        </div>

        <div className={styles.createdActions}>
          <ButtonLink href="/manage" variant="secondary">Go to overview</ButtonLink>
          <Button variant="primary" iconStart="plus" onClick={onAddAnother}>
            Add another moderator
          </Button>
        </div>
      </section>
    </div>
  );
}

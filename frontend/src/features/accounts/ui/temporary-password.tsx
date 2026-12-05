"use client";

import { useState } from "react";
import { Alert, Button } from "@/src/components/ui";
import styles from "./accounts-view.module.css";

/** ACC-07a · The reset's temporary password, shown this once. It lives only in memory until the drawer closes. */
export function TemporaryPassword({ name, password }: { name: string; password: string }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");

  async function copyPassword() {
    try {
      await navigator.clipboard.writeText(password);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <div className={styles.secretBlock}>
      <Alert tone="warning" title="Copy the temporary password now">
        It won&apos;t be shown again. Share it with {name} securely; they must set a new password when they sign in.
      </Alert>
      <div className={styles.secret}>
        <span className={styles.secretValue} aria-label="Temporary password">{password}</span>
        <Button size="sm" variant="secondary" onClick={() => void copyPassword()}>
          Copy
        </Button>
        <span className={styles.copied} aria-live="polite">
          {copy === "copied" ? "Copied" : copy === "failed" ? "Couldn't copy. Select the password and copy it yourself." : ""}
        </span>
      </div>
    </div>
  );
}

import type { FormHTMLAttributes, ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Alert } from "@/src/components/ui/Alert";
import styles from "./AuthCard.module.css";

export type AuthCardProps = Omit<FormHTMLAttributes<HTMLFormElement>, "title"> & {
  title: ReactNode;
  description?: ReactNode;
  /** Form-level error (wrong credentials, rate limit). Field errors go on the fields. */
  error?: ReactNode;
  /** Optional illustration above the title (verify-email: <Wingo mood="ready" size={110} />). */
  art?: ReactNode;
  /** Fields + the ONE primary submit button. */
  children: ReactNode;
  /** Secondary links below the action: "Forgot password?", "Create an account". */
  footer?: ReactNode;
};

/**
 * A1 · Authentication form — one card for sign in, register, verify, forgot and reset.
 * Title → context → error summary → fields → one primary action → secondary links. Max 440px.
 */
export function AuthCard({ title, description, error, art, children, footer, className, noValidate = true, ...form }: AuthCardProps) {
  return (
    <form className={cx(styles.card, className)} noValidate={noValidate} {...form}>
      {art ? <div className={styles.art}>{art}</div> : null}
      <h1 className={styles.title}>{title}</h1>
      {description ? <p className={styles.description}>{description}</p> : null}
      {error ? <Alert tone="danger" title={error} /> : null}
      <div className={styles.fields}>{children}</div>
      {footer ? <div className={styles.footer}>{footer}</div> : null}
    </form>
  );
}

import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { Icon, type IconName } from "./Icon";
import { Spinner } from "./Spinner";
import styles from "./Button.module.css";

/**
 * primary   — orange. The ONE forward action in a view (Search, Book, Save, Publish).
 * strong    — midnight. Commitments with money or finality (Pay, Confirm change). Replaces primary on that step.
 * secondary — outlined. Alternative actions.
 * ghost     — text-like. Cancel, dismiss, low-emphasis.
 * danger    — destructive, only inside a confirmation step.
 */
export type ButtonVariant = "primary" | "strong" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

type StyleProps = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  iconStart?: IconName;
  iconEnd?: IconName;
  fullWidth?: boolean;
};

export function buttonClassName({ variant = "secondary", size = "md", fullWidth }: StyleProps, extra?: string) {
  return cx(styles.button, styles[variant], styles[size], fullWidth && styles.full, extra);
}

export type ButtonProps = StyleProps &
  ButtonHTMLAttributes<HTMLButtonElement> & {
    /** Shows a spinner, keeps the width, blocks repeat clicks (critical for payments). */
    loading?: boolean;
    /** Present-tense label while loading, e.g. "Booking…". */
    loadingLabel?: string;
  };

export function Button({
  variant = "secondary",
  size = "md",
  iconStart,
  iconEnd,
  fullWidth,
  loading = false,
  loadingLabel,
  className,
  children,
  disabled,
  type = "button",
  onClick,
  ...rest
}: ButtonProps) {
  const iconSize = size === "sm" ? 16 : 20;
  return (
    <button
      type={type}
      className={buttonClassName({ variant, size, fullWidth }, className)}
      disabled={disabled}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      data-loading={loading || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
      {...rest}
    >
      {loading ? <Spinner size={iconSize - 2} label="" /> : iconStart ? <Icon name={iconStart} size={iconSize} /> : null}
      <span>{loading && loadingLabel ? loadingLabel : children}</span>
      {!loading && iconEnd ? <Icon name={iconEnd} size={iconSize} /> : null}
    </button>
  );
}

export type ButtonLinkProps = StyleProps & ComponentProps<typeof Link> & { children: ReactNode };

/** Navigation styled as a button. Use for actions that change the URL. */
export function ButtonLink({ variant = "secondary", size = "md", iconStart, iconEnd, fullWidth, className, children, ...rest }: ButtonLinkProps) {
  const iconSize = size === "sm" ? 16 : 20;
  return (
    <Link className={buttonClassName({ variant, size, fullWidth }, className)} {...rest}>
      {iconStart ? <Icon name={iconStart} size={iconSize} /> : null}
      <span>{children}</span>
      {iconEnd ? <Icon name={iconEnd} size={iconSize} /> : null}
    </Link>
  );
}

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  icon: IconName;
  /** Required: becomes aria-label and tooltip. */
  label: string;
  variant?: Exclude<ButtonVariant, "danger">;
  size?: ButtonSize;
};

/** Icon-only button for universal actions (close, notifications, more, search, favourite). */
export function IconButton({ icon, label, variant = "ghost", size = "md", className, type = "button", ...rest }: IconButtonProps) {
  return (
    <button type={type} aria-label={label} title={label} className={cx(buttonClassName({ variant, size }), styles.icon, className)} {...rest}>
      <Icon name={icon} size={size === "sm" ? 16 : 20} />
    </button>
  );
}

import type { ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import type { Tone } from "@/src/lib/status";
import { Icon, type IconName } from "./Icon";
import styles from "./Alert.module.css";

const ICON: Record<Tone, IconName> = { success: "success", warning: "clock", danger: "error", info: "info", neutral: "info" };

export type AlertProps = {
  tone?: Tone;
  title: ReactNode;
  children?: ReactNode;
  /** One follow-up action: a link or button. */
  action?: ReactNode;
  icon?: IconName;
  className?: string;
};

/**
 * Inline feedback placed where the problem is. Danger alerts are announced immediately (role="alert");
 * others politely (role="status"). Page-wide banners: same component at the top of <main>, account-level states only.
 */
export function Alert({ tone = "info", title, children, action, icon, className }: AlertProps) {
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cx(styles.alert, styles[tone], className)}>
      <Icon name={icon ?? ICON[tone]} size={20} className={styles.icon} />
      <div className={styles.body}>
        <strong className={styles.title}>{title}</strong>
        {children ? <div className={styles.text}>{children}</div> : null}
      </div>
      {action ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
}

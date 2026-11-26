import Image from "next/image";
import type { ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import styles from "./LandscapeBand.module.css";

export type LandscapeBandProps = {
  children?: ReactNode;
  /** hero: public pages (full scene) · strip: traveler app header horizon · footer: closing band. */
  variant?: "hero" | "strip" | "footer";
  /** Art pinned bottom-right, standing on the field (e.g. <WingoHero>). */
  art?: ReactNode;
  as?: "header" | "section" | "footer" | "div";
  className?: string;
};

/**
 * Signature #1: sky → clouds → hedgerow → field, with paper grain.
 * Text and controls go ONLY in the flat sky area (children are padded above the landscape).
 * Text on sky is midnight — never cream (2.5:1 fails).
 */
export function LandscapeBand({ children, variant = "hero", art, as: Tag = "section", className }: LandscapeBandProps) {
  return (
    <Tag className={cx(styles.band, styles[variant], className)}>
      <div className={styles.content}>{children}</div>
      <Image src="/brand/landscape.jpg" alt="" aria-hidden="true" width={2880} height={1040} sizes="100vw" className={styles.scape} priority={variant === "hero"} />
      {art ? <div className={styles.art}>{art}</div> : null}
    </Tag>
  );
}
